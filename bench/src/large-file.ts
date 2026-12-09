// SPDX-License-Identifier: GPL-3.0-or-later

// A Galatsa file with one large asset, for the measurement of saving and
// opening in the desktop app (scripts/desktop-check.ts, the check "large";
// docs/adr/0067-saving-and-opening-in-pieces.md). The asset's bytes are made
// a piece at a time and never held whole.
//
// Usage: node --conditions=@galatsa/source bench/src/large-file.ts make <file> <bytes>
//        node --conditions=@galatsa/source bench/src/large-file.ts check <file> <id>
//        node --conditions=@galatsa/source bench/src/large-file.ts make-video <file> <video> <type>
//
// make: writes the file; prints { id, size, fileSize } as JSON.
// make-video: writes a file with the video at the path <video> (media type
// <type>) as a video element, for the measurement of playing from the disk
// (the check "play", docs/adr/0068); prints { id, size, fileSize }.
// check: reads the file with Galatsa's reader and the asset's bytes against
// its id and CRC-32, a piece at a time; prints { ok, fileSize, ... } as JSON.

import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { crc32 as zlibCrc32 } from "node:zlib";
import type { AssetId } from "@galatsa/core";
import { addAsset, addElement, initDocument, setExt } from "@galatsa/core/ydoc";
import { planGalatsaFile, readGalatsaFileFrom } from "@galatsa/format";
import * as Y from "yjs";

const PIECE = 8 * 1024 ** 2;

/** An asset's content: `size` bytes of noise, each piece numbered. */
function* content(size: number): Generator<Uint8Array> {
  const block = new Uint8Array(1024 ** 2);
  let x = 0x9e3779b9;
  for (let i = 0; i < block.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    block[i] = x & 0xff;
  }
  const piece = new Uint8Array(PIECE);
  for (let at = 0, n = 0; at < size; at += PIECE, n++) {
    for (let k = 0; k < PIECE; k += block.length) piece.set(block, k);
    new DataView(piece.buffer).setFloat64(0, n, true);
    yield piece.subarray(0, Math.min(PIECE, size - at));
  }
}

async function make(path: string, size: number): Promise<void> {
  const hash = createHash("sha256");
  let crc = 0;
  for (const piece of content(size)) {
    hash.update(piece);
    crc = zlibCrc32(piece, crc);
  }
  const id = `sha256-${hash.digest("hex")}` as AssetId;
  const doc = new Y.Doc();
  initDocument(doc, { id: "large-file", title: "Large file" });
  addElement(doc, {
    id: "X",
    type: "galatsa.shapes/shape",
    x: 0,
    y: 0,
    size: { w: 100, h: 100 },
  });
  addAsset(doc, id, { mediaType: "video/mp4", byteLength: size, name: "large.mp4" });
  setExt(doc, "X", "check.media", id);
  const { plan } = planGalatsaFile(doc, (asset) =>
    asset === id ? { size, crc32: crc >>> 0 } : undefined,
  );
  const file = await open(path, "w");
  try {
    for (const part of plan.parts)
      for (const piece of part.kind === "bytes" ? [part.bytes] : content(size))
        await file.write(piece);
  } finally {
    await file.close();
  }
  console.log(JSON.stringify({ id, size, fileSize: plan.size }));
}

/** The file at `path`, a piece at a time. */
async function* pieces(path: string): AsyncGenerator<Uint8Array> {
  const file = await open(path, "r");
  try {
    const piece = new Uint8Array(PIECE);
    for (;;) {
      const { bytesRead } = await file.read(piece, 0, PIECE, null);
      if (bytesRead === 0) return;
      yield piece.subarray(0, bytesRead);
    }
  } finally {
    await file.close();
  }
}

async function makeVideo(path: string, video: string, mediaType: string): Promise<void> {
  const hash = createHash("sha256");
  let crc = 0;
  let size = 0;
  for await (const piece of pieces(video)) {
    hash.update(piece);
    crc = zlibCrc32(piece, crc);
    size += piece.length;
  }
  const id = `sha256-${hash.digest("hex")}` as AssetId;
  const doc = new Y.Doc();
  initDocument(doc, { id: "long-video", title: "Long video" });
  addAsset(doc, id, { mediaType, byteLength: size, name: "long-video" });
  addElement(doc, {
    id: "V",
    type: "galatsa.media/video",
    x: 0,
    y: 0,
    size: { w: 1600, h: 900 },
    data: { asset: id },
  });
  const { plan } = planGalatsaFile(doc, (asset) =>
    asset === id ? { size, crc32: crc >>> 0 } : undefined,
  );
  const file = await open(path, "w");
  try {
    for (const part of plan.parts) {
      if (part.kind === "bytes") await file.write(part.bytes);
      else for await (const piece of pieces(video)) await file.write(piece);
    }
  } finally {
    await file.close();
  }
  console.log(JSON.stringify({ id, size, fileSize: plan.size }));
}

async function check(path: string, id: string): Promise<void> {
  const file = await open(path, "r");
  try {
    const size = (await file.stat()).size;
    const read = await readGalatsaFileFrom({
      size,
      read: async (start, end) => {
        const out = new Uint8Array(end - start);
        let at = 0;
        while (at < out.length) {
          const { bytesRead } = await file.read(out, at, out.length - at, start + at);
          if (bytesRead === 0) throw new Error("The file ended early");
          at += bytesRead;
        }
        return out;
      },
    });
    const found = read.assets.get(id as AssetId);
    if (found?.kind !== "range") {
      console.log(JSON.stringify({ ok: false, fileSize: size, why: "asset not found" }));
      return;
    }
    const hash = createHash("sha256");
    let crc = 0;
    const piece = new Uint8Array(PIECE);
    for (let at = found.offset; at < found.offset + found.size; at += PIECE) {
      const length = Math.min(PIECE, found.offset + found.size - at);
      const { bytesRead } = await file.read(piece, 0, length, at);
      hash.update(piece.subarray(0, bytesRead));
      crc = zlibCrc32(piece.subarray(0, bytesRead), crc);
    }
    const ok =
      `sha256-${hash.digest("hex")}` === id &&
      crc >>> 0 === found.crc32 &&
      read.snapshot.elements["X"] !== undefined;
    console.log(JSON.stringify({ ok, fileSize: size, assetSize: found.size }));
  } finally {
    await file.close();
  }
}

const [command, path, value, type] = process.argv.slice(2);
if (command === "make" && path !== undefined && value !== undefined)
  await make(path, Number(value));
else if (command === "make-video" && path !== undefined && value !== undefined)
  await makeVideo(path, value, type ?? "video/mp4");
else if (command === "check" && path !== undefined && value !== undefined)
  await check(path, value);
else {
  console.error(
    "Usage: node --conditions=@galatsa/source bench/src/large-file.ts make <file> <bytes> | check <file> <id> | make-video <file> <video> <type>",
  );
  process.exit(2);
}
