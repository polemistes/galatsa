// SPDX-License-Identifier: GPL-3.0-or-later

// Zip64 (section 9.1 of docs/adr/0001-document-model-and-file-format.md): used
// only where a value does not fit, in one fixed form, and read only in that
// form. Small files are written with zip64 starting low; files over 4 GiB are
// planned and read through a source that has the plan's bytes and makes up the
// assets', which the reader never reads. A real file over 4 GiB is written and
// read with unzip and 7-Zip by bench/src/zip64-check.ts.

import type { AssetId } from "@galatsa/core";
import { seededRandom } from "@galatsa/core/testing";
import {
  addAsset,
  addElement,
  initDocument,
  setExt,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { FileFormatError } from "./errors.ts";
import {
  planGalatsaFile,
  readGalatsaFile,
  readGalatsaFileFrom,
  writeGalatsaFile,
  type FilePlan,
} from "./file.ts";
import { assetIdOf } from "./hash.ts";
import { utf8 } from "./json.ts";
import {
  DEFAULT_ZIP_LIMITS,
  MAX_ZIP_ENTRIES,
  ZIP64_THRESHOLDS,
  bytesSource,
  openZip,
  openZipFrom,
  planZip,
  readZip,
  writeZip,
  type RandomAccessSource,
  type Zip64Thresholds,
  type ZipEntryInput,
  type ZipPlan,
} from "./zip.ts";

const GiB = 1024 ** 3;

/** A source over a plan: its bytes, and zeros for what it only refers to. */
function planSource(plan: ZipPlan<unknown> | FilePlan): RandomAccessSource & {
  reads: number;
} {
  const pieces: { start: number; bytes: Uint8Array | null; size: number }[] = [];
  let at = 0;
  for (const part of plan.parts) {
    const bytes =
      part instanceof Uint8Array
        ? part
        : "kind" in part && part.kind === "bytes"
          ? part.bytes
          : null;
    const size = bytes?.length ?? (part as { size: number }).size;
    pieces.push({ start: at, bytes, size });
    at += size;
  }
  const source = {
    size: plan.size,
    reads: 0,
    read: (start: number, end: number) => {
      source.reads++;
      const out = new Uint8Array(end - start);
      for (const piece of pieces) {
        if (piece.bytes === null) continue;
        const from = Math.max(start, piece.start);
        const to = Math.min(end, piece.start + piece.size);
        if (from < to)
          out.set(
            piece.bytes.subarray(from - piece.start, to - piece.start),
            from - start,
          );
      }
      return Promise.resolve(out);
    },
  };
  return source;
}

function limits(zip64: Zip64Thresholds) {
  return { ...DEFAULT_ZIP_LIMITS, zip64 };
}

async function codeOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
    return "no error";
  } catch (error) {
    return error instanceof FileFormatError ? error.code : `other: ${String(error)}`;
  }
}

/** The records of an archive, parsed independently of the reader. */
interface Parsed {
  locals: { version: number; csize: number; usize: number; extra: number[] }[];
  centrals: {
    name: string;
    made: number;
    version: number;
    csize: number;
    usize: number;
    offset: number;
    extra: number[];
  }[];
  end: { onDisk: number; count: number; cdSize: number; cdOffset: number };
  end64: number[] | null;
  locator: number[] | null;
}

function parse(bytes: Uint8Array): Parsed {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => v.getUint16(at, true);
  const u32 = (at: number) => v.getUint32(at, true);
  const u64 = (at: number) => Number(v.getBigUint64(at, true));
  const words = (at: number, length: number) => {
    // The extra area as [id, size, values...] with 8-byte values.
    if (length === 0) return [];
    const out = [u16(at), u16(at + 2)];
    for (let x = at + 4; x < at + length; x += 8) out.push(u64(x));
    return out;
  };
  const e = bytes.length - 22;
  const end = {
    onDisk: u16(e + 8),
    count: u16(e + 10),
    cdSize: u32(e + 12),
    cdOffset: u32(e + 16),
  };
  let locator: number[] | null = null;
  let end64: number[] | null = null;
  let cdOffset = end.cdOffset;
  let count = end.count;
  if (u32(e - 20) === 0x07064b50) {
    locator = [u32(e - 16), u64(e - 12), u32(e - 4)];
    const z = locator[1]!;
    end64 = [
      u32(z),
      u64(z + 4),
      u16(z + 12),
      u16(z + 14),
      u32(z + 16),
      u32(z + 20),
      u64(z + 24),
      u64(z + 32),
      u64(z + 40),
      u64(z + 48),
    ];
    count = end64[7]!;
    cdOffset = end64[9]!;
  }
  const centrals: Parsed["centrals"] = [];
  const locals: Parsed["locals"] = [];
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    const nameLength = u16(at + 28);
    const extraLength = u16(at + 30);
    centrals.push({
      name: String.fromCharCode(...bytes.subarray(at + 46, at + 46 + nameLength)),
      made: u16(at + 4),
      version: u16(at + 6),
      csize: u32(at + 20),
      usize: u32(at + 24),
      offset: u32(at + 42),
      extra: words(at + 46 + nameLength, extraLength),
    });
    at += 46 + nameLength + extraLength;
  }
  // Local headers, for files small enough to hold them all.
  for (const central of centrals) {
    const offset =
      central.offset === 0xffffffff
        ? central.extra[central.extra.length - 1]!
        : central.offset;
    const l = offset;
    locals.push({
      version: u16(l + 4),
      csize: u32(l + 18),
      usize: u32(l + 22),
      extra: words(l + 30 + u16(l + 26), u16(l + 28)),
    });
  }
  return { locals, centrals, end, end64, locator };
}

const M = 0xffffffff;

describe("zip64, written only where needed", () => {
  it("an archive whose values all fit is plain zip: version 2.0, no extra fields, no zip64 records", () => {
    const bytes = writeZip([
      { name: "a", data: utf8("x".repeat(5000)), compress: false },
      { name: "b", data: utf8("y".repeat(5000)), compress: true },
    ]);
    const p = parse(bytes);
    expect(p.locator).toBeNull();
    for (const c of p.centrals)
      expect([c.made, c.version, c.extra]).toEqual([20, 20, []]);
    for (const l of p.locals) expect([l.version, l.extra]).toEqual([20, []]);
  });

  it("each value that does not fit gets its zip64 field, and only that one, in the standard's order", () => {
    const zip64 = { field: 100, count: 0xffff };
    const text = utf8("t".repeat(1000)); // deflates to far less than 100 bytes
    const entries: ZipEntryInput[] = [
      { name: "a", data: new Uint8Array(50).fill(1), compress: false },
      { name: "b", data: new Uint8Array(200).fill(2), compress: false },
      { name: "c", data: new Uint8Array(10).fill(3), compress: false },
      { name: "d", data: text, compress: true },
    ];
    const bytes = writeZip(entries, { zip64 });
    const p = parse(bytes);
    const [a, b, c, d] = p.centrals;
    // a: at 0 and small: plain.
    expect([a!.version, a!.extra, p.locals[0]!.extra]).toEqual([20, [], []]);
    // b: both sizes in the directory, at an offset that still fits; both sizes
    // in the local header too.
    expect([b!.version, b!.usize, b!.csize, b!.offset]).toEqual([45, M, M, 81]);
    expect(b!.extra).toEqual([1, 16, 200, 200]);
    expect(p.locals[1]).toEqual({
      version: 45,
      csize: M,
      usize: M,
      extra: [1, 16, 200, 200],
    });
    // c: small, but it starts past the threshold: only the offset, and the
    // local header has nothing of zip64.
    expect([c!.version, c!.usize, c!.csize, c!.offset]).toEqual([45, 10, 10, M]);
    expect(c!.extra.slice(0, 2)).toEqual([1, 8]);
    expect(p.locals[2]!.extra).toEqual([]);
    // d: the size inflated does not fit, the compressed one does; the offset
    // does not. In the directory: size, then offset. In the local header: both sizes.
    expect([d!.usize, d!.csize < 100, d!.offset]).toEqual([M, true, M]);
    expect(d!.extra.slice(0, 3)).toEqual([1, 16, 1000]);
    expect(p.locals[3]!.extra.slice(0, 3)).toEqual([1, 16, 1000]);
    expect([p.locals[3]!.usize, p.locals[3]!.csize]).toEqual([M, M]);
    // The directory starts past the threshold and is larger than it: its
    // offset and size are marked, the count is not; the zip64 end record has
    // them all.
    expect(p.end).toMatchObject({ onDisk: 4, count: 4, cdSize: M, cdOffset: M });
    expect(p.end64!.slice(0, 8)).toEqual([0x06064b50, 44, 45, 45, 0, 0, 4, 4]);
    expect(p.locator![0]).toBe(0);
    expect(p.locator![2]).toBe(1);
    expect(p.locator![1]).toBe(bytes.length - 22 - 20 - 56);
    // Read back with the same thresholds, from bytes and from a source.
    const read = readZip(bytes, limits(zip64));
    expect([...read.keys()]).toEqual(["a", "b", "c", "d"]);
    expect(read.get("d")).toEqual(text);
    // Another reader finds the same.
    const theirs = unzipSync(bytes);
    for (const [name, data] of read) expect(theirs[name]).toEqual(data);
  });

  it("more entries than the count threshold: the counts are marked, the rest is not", async () => {
    const zip64 = { field: 0xffffffff, count: 3 };
    const entries = [0, 1, 2].map((i) => ({
      name: `e${i}`,
      data: new Uint8Array([i]),
      compress: false,
    }));
    const bytes = writeZip(entries, { zip64 });
    const p = parse(bytes);
    expect(p.end).toEqual({
      onDisk: 0xffff,
      count: 0xffff,
      cdSize: p.end64![8],
      cdOffset: p.end64![9],
    });
    for (const c of p.centrals) expect(c.extra).toEqual([]);
    expect(readZip(bytes, limits(zip64)).size).toBe(3);
    expect((await openZipFrom(bytesSource(bytes), limits(zip64))).entries.size).toBe(3);
    // Two entries are below it: plain zip.
    expect(parse(writeZip(entries.slice(0, 2), { zip64 })).locator).toBeNull();
  });

  it("the real count threshold: 65 534 entries are plain zip, 65 535 are zip64", () => {
    const entries = Array.from({ length: 0xffff }, (_, i) => ({
      name: `e${i}`,
      data: new Uint8Array(0),
      compress: false,
    }));
    const most = writeZip(entries.slice(0, 0xfffe));
    expect(parse(most).locator).toBeNull();
    const more = writeZip(entries);
    expect(parse(more).end.count).toBe(0xffff);
    expect(parse(more).end64![7]).toBe(0xffff);
    expect(openZip(more, DEFAULT_ZIP_LIMITS, () => false).damaged.size).toBe(0);
    expect(MAX_ZIP_ENTRIES).toBeGreaterThan(0xffff);
  });
});

describe("files over 4 GiB, planned and read without their assets' bytes", () => {
  const ref = (name: string, size: number) => ({ name, ref: name, size, crc32: 7 });

  it("an entry that starts at 0xFFFFFFFE is plain; at 0xFFFFFFFF, its offset is zip64", async () => {
    // The local header of "a" is 31 bytes, of "b" too.
    for (const [start, marked] of [
      [0xfffffffe, false],
      [0xffffffff, true],
    ] as const) {
      const plan = planZip([ref("a", start - 31), ref("b", 5), ref("c", 5)]);
      const source = planSource(plan);
      const contents = await openZipFrom(
        source,
        DEFAULT_ZIP_LIMITS,
        () => true,
        () => true,
      );
      expect(contents.located.get("b")).toEqual({
        offset: start + 31,
        size: 5,
        crc32: 7,
      });
      expect(contents.located.get("c")!.offset).toBe(start + 31 + 5 + 31);
      // The directory, as written: b's offset marked or not.
      const tail = await source.read(plan.size - 22 - 76 - 200, plan.size);
      const centralB = indexOfName(tail, "b") - 46;
      const offset = new DataView(tail.buffer).getUint32(centralB + 42, true);
      expect(offset === M).toBe(marked);
      if (!marked) expect(offset).toBe(start);
    }
  });

  it("an entry of 0xFFFFFFFE bytes is plain; of 0xFFFFFFFF bytes, zip64", async () => {
    for (const [size, marked] of [
      [0xfffffffe, false],
      [0xffffffff, true],
    ] as const) {
      const plan = planZip([ref("a", size)]);
      const first = plan.parts[0] as Uint8Array;
      const local = new DataView(first.buffer, first.byteOffset);
      expect(local.getUint32(18, true) === M).toBe(marked);
      expect(local.getUint16(28, true)).toBe(marked ? 20 : 0);
      const contents = await openZipFrom(
        planSource(plan),
        DEFAULT_ZIP_LIMITS,
        () => true,
        () => true,
      );
      expect(contents.located.get("a")).toEqual({
        offset: marked ? 51 : 31,
        size,
        crc32: 7,
      });
    }
  });

  it("a presentation with a video of 5 GiB is planned and opened with it in place", async () => {
    const doc = new Y.Doc();
    initDocument(doc, { id: "d" });
    addElement(doc, {
      id: "X",
      type: "galatsa.shapes/shape",
      x: 0,
      y: 0,
      size: { w: 1, h: 1 },
    });
    const video = `sha256-${"a".repeat(64)}` as AssetId;
    const image = await assetIdOf(new Uint8Array([1, 2, 3]));
    addAsset(doc, video, { mediaType: "video/mp4", byteLength: 5 * GiB });
    addAsset(doc, image, { mediaType: "image/png", byteLength: 3 });
    setExt(doc, "X", "test.video", video);
    setExt(doc, "X", "test.image", image);
    const facts = new Map([
      [video, { size: 5 * GiB, crc32: 0x1234 }],
      [image, { size: 3, crc32: 0x55bc801d }],
    ]);
    const { plan, warnings } = planGalatsaFile(doc, (id) => facts.get(id));
    expect(warnings).toEqual([]);
    expect(plan.size).toBeGreaterThan(5 * GiB);
    // The plan names the assets in order, and holds no byte of them.
    expect(
      plan.parts.filter((p) => p.kind === "asset").map((p) => p.kind === "asset" && p.id),
    ).toEqual([video, image].sort());
    const bytesInPlan = plan.parts.reduce(
      (n, p) => n + (p.kind === "bytes" ? p.bytes.length : 0),
      0,
    );
    expect(bytesInPlan).toBeLessThan(100_000);
    const source = planSource(plan);
    const read = await readGalatsaFileFrom(source);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.mergeIdentityKept).toBe(true);
    expect(read.warnings).toEqual([]);
    const at = read.assets.get(video);
    expect(at).toMatchObject({ kind: "range", size: 5 * GiB, crc32: 0x1234 });
    expect(read.assets.get(image)).toMatchObject({
      kind: "range",
      size: 3,
      crc32: 0x55bc801d,
    });
    // The places are the plan's.
    let offset = 0;
    for (const part of plan.parts) {
      if (part.kind === "asset")
        expect((read.assets.get(part.id) as { offset: number }).offset).toBe(offset);
      offset += part.kind === "bytes" ? part.bytes.length : part.size;
    }
    // A handful of reads, not one per byte or per entry.
    expect(source.reads).toBeLessThan(10);
  });
});

describe("zip64 in any other form is damage", () => {
  const low = { field: 100, count: 0xffff };
  const entries: ZipEntryInput[] = [
    { name: "a", data: new Uint8Array(50).fill(1), compress: false },
    { name: "b", data: new Uint8Array(200).fill(2), compress: false },
    { name: "c", data: new Uint8Array(10).fill(3), compress: false },
  ];
  const good = writeZip(entries, { zip64: low });

  async function both(
    bytes: Uint8Array,
    zip64: Zip64Thresholds = low,
  ): Promise<[string, string]> {
    return [
      await codeOf(() => openZip(bytes, limits(zip64))),
      await codeOf(() => openZipFrom(bytesSource(bytes), limits(zip64))),
    ];
  }

  function patch(edit: (v: DataView, bytes: Uint8Array) => void): Uint8Array {
    const bytes = good.slice();
    edit(new DataView(bytes.buffer), bytes);
    return bytes;
  }
  const end = good.length - 22;
  const locator = end - 20;
  const end64 = locator - 56;
  const centralOf = (bytes: Uint8Array, name: string) => indexOfCentral(bytes, name);

  it("the file is good as written", async () => {
    expect(await both(good)).toEqual(["no error", "no error"]);
  });

  const cases: [string, (v: DataView, bytes: Uint8Array) => void][] = [
    [
      "a zip64 end record with extensible data",
      (v) => v.setBigUint64(end64 + 4, 45n, true),
    ],
    ["a locator that counts no disks", (v) => v.setUint32(locator + 16, 0, true)],
    ["a locator on another disk", (v) => v.setUint32(locator + 4, 1, true)],
    [
      "a locator that points elsewhere",
      (v) => v.setBigUint64(locator + 8, BigInt(end64 - 1), true),
    ],
    [
      "a zip64 end record whose counts differ",
      (v) => v.setBigUint64(end64 + 24, 4n, true),
    ],
    [
      "a value larger than a safe integer",
      (v) => v.setBigUint64(end64 + 48, 2n ** 60n, true),
    ],
    ["the end record's offset not marked", (v) => v.setUint32(end + 16, 255, true)],
    [
      "the end record's count marked when it fits",
      (v) => v.setUint16(end + 10, 0xffff, true),
    ],
    [
      "a zip64 field of another kind",
      (v, b) => v.setUint16(centralOf(b, "b") + 46 + 1, 0x000a, true),
    ],
    [
      "a size marked in the directory but given as it is in the local header",
      (v) => v.setUint32(81 + 18, 200, true),
    ],
    [
      "the local header's zip64 field shorter",
      (v) => v.setUint16(81 + 30 + 1 + 2, 8, true),
    ],
    ["a disk number marked", (v, b) => v.setUint16(centralOf(b, "c") + 34, 0xffff, true)],
  ];
  for (const [name, edit] of cases) {
    it(name, async () => {
      expect(await both(patch(edit))).toEqual(["damaged", "damaged"]);
    });
  }

  it("zip64 where the reader's threshold says the value fits", async () => {
    // Written with zip64 from 100 bytes, read with the real thresholds.
    expect(await both(good, ZIP64_THRESHOLDS)).toEqual(["damaged", "damaged"]);
  });

  it("a value that should have been zip64", async () => {
    const plain = writeZip(entries);
    expect(await both(plain, low)).toEqual(["damaged", "damaged"]);
  });

  it("a locator where nothing is marked, and marks without a locator", async () => {
    const plain = writeZip(entries);
    const withLocator = new Uint8Array(plain.length + 20);
    withLocator.set(plain.subarray(0, plain.length - 22));
    new DataView(withLocator.buffer).setUint32(plain.length - 22, 0x07064b50, true);
    withLocator.set(plain.subarray(plain.length - 22), plain.length - 2);
    expect(await both(withLocator, ZIP64_THRESHOLDS)).toEqual(["damaged", "damaged"]);
    const marked = plain.slice();
    new DataView(marked.buffer).setUint32(marked.length - 22 + 12, M, true);
    expect(await both(marked, ZIP64_THRESHOLDS)).toEqual(["damaged", "damaged"]);
  });
});

describe("damaged files", () => {
  it("200 damaged files, zip64 ones among them: each opens or is refused with a code, the same from bytes and from a source", async () => {
    const random = seededRandom(20261209);
    const int = (n: number) => Math.floor(random() * n);
    const doc = new Y.Doc();
    initDocument(doc, { id: "d" });
    addElement(doc, {
      id: "X",
      type: "galatsa.shapes/shape",
      x: 0,
      y: 0,
      size: { w: 1, h: 1 },
    });
    const media = [new Uint8Array(400).fill(5), new Uint8Array(150).fill(6)];
    const ids = await Promise.all(media.map((m) => assetIdOf(m)));
    ids.forEach((id, i) => {
      addAsset(doc, id, { mediaType: "image/png", byteLength: media[i]!.length });
      setExt(doc, "X", `test.m${i}`, id);
    });
    const source = (id: AssetId) => media[ids.indexOf(id)];
    const low = { field: 300, count: 4 };
    const files = [
      { bytes: writeGalatsaFile(doc, source).bytes, zip64: ZIP64_THRESHOLDS },
      {
        bytes: writeGalatsaFile(doc, source, { limits: { zip64: low } }).bytes,
        zip64: low,
      },
    ];
    let opened = 0;
    for (let n = 0; n < 200; n++) {
      const file = files[n % 2]!;
      let bytes = file.bytes.slice();
      const kind = int(5);
      if (kind === 0) {
        // A byte anywhere.
        bytes[int(bytes.length)]! ^= 1 + int(255);
      } else if (kind === 1) {
        // A byte of the directory and the end records, zip64's among them.
        const from = Math.floor(bytes.length * 0.6);
        bytes[from + int(bytes.length - from)]! ^= 1 + int(255);
      } else if (kind === 2) {
        // A field of the end records set to a marker or a large value.
        const at = bytes.length - 1 - int(98);
        bytes[at] = [0xff, 0x00, 0x80][int(3)]!;
      } else if (kind === 3) {
        bytes = bytes.slice(0, int(bytes.length));
      } else {
        const at = int(bytes.length);
        const extra = new Uint8Array(1 + int(30)).map(() => int(256));
        const grown = new Uint8Array(bytes.length + extra.length);
        grown.set(bytes.subarray(0, at));
        grown.set(extra, at);
        grown.set(bytes.subarray(at), at + extra.length);
        bytes = grown;
      }
      const options = { limits: limits(file.zip64) };
      const fromBytes = await codeOf(() => readGalatsaFile(bytes, options));
      const fromSource = await codeOf(() =>
        readGalatsaFileFrom(bytesSource(bytes), options),
      );
      expect(fromBytes, `file ${n}`).not.toMatch(/^other/);
      expect(fromSource, `file ${n}`).toBe(fromBytes);
      if (fromBytes === "no error") opened++;
    }
    // Some damage costs only an asset or the merge identity, and the file opens.
    expect(opened).toBeGreaterThan(0);
    expect(opened).toBeLessThan(200);
  });
});

function indexOfName(bytes: Uint8Array, name: string): number {
  for (let i = 46; i < bytes.length; i++) {
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    if (
      v.getUint32(i - 46, true) === 0x02014b50 &&
      v.getUint16(i - 46 + 28, true) === name.length &&
      String.fromCharCode(...bytes.subarray(i, i + name.length)) === name
    )
      return i;
  }
  throw new Error(`no entry ${name}`);
}

function indexOfCentral(bytes: Uint8Array, name: string): number {
  return indexOfName(bytes, name) - 46;
}
