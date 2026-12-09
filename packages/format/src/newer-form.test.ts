// SPDX-License-Identifier: GPL-3.0-or-later

// A file from a newer version whose archive is in a form this reader does not
// take (docs/adr/0001-document-model-and-file-format.md, section 9.4): its
// manifest, at its fixed place right after `mimetype`, is read before the
// archive is refused, and the user is told to get a newer Galatsa, not that
// the file is damaged. Files in the form Galatsa writes are read and refused
// as before.

import { buildSampleDocument } from "@galatsa/core/testing";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { FileFormatError } from "./errors.ts";
import { readGalatsaFile, readGalatsaFileFrom, writeGalatsaFile } from "./file.ts";
import { fromUtf8, utf8 } from "./json.ts";
import { MIMETYPE } from "./layout.ts";
import { bytesSource, readLeadingEntries, writeZip } from "./zip.ts";

/** A small archive in the form Galatsa writes, with this minimum reader version. */
function archive(minReaderVersion: number, mimetype = MIMETYPE): Uint8Array {
  return writeZip([
    { name: "mimetype", data: utf8(mimetype), compress: false },
    {
      name: "manifest.json",
      data: utf8(
        JSON.stringify({
          format: "galatsa",
          formatVersion: Math.max(1, minReaderVersion),
          minReaderVersion,
          generator: "test",
        }),
      ),
      compress: false,
    },
    { name: "document.json", data: utf8("{}"), compress: true },
  ]);
}

/** The archive with a comment: a form Galatsa's reader refuses. */
function withComment(bytes: Uint8Array): Uint8Array {
  const comment = utf8("a newer form");
  const out = new Uint8Array(bytes.length + comment.length);
  out.set(bytes);
  out.set(comment, bytes.length);
  new DataView(out.buffer).setUint16(bytes.length - 2, comment.length, true);
  return out;
}

/** The archive with more after its end: as if a newer version appended to it. */
function withMoreAfter(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 100);
  out.set(bytes);
  out.fill(7, bytes.length);
  return out;
}

async function codes(bytes: Uint8Array): Promise<string[]> {
  const out: string[] = [];
  for (const read of [
    () => readGalatsaFile(bytes),
    () => readGalatsaFileFrom(bytesSource(bytes)),
  ]) {
    try {
      await read();
      out.push("read");
    } catch (error) {
      out.push(error instanceof FileFormatError ? error.code : `other: ${String(error)}`);
    }
  }
  return out;
}

describe("a file from a newer version in another archive form", () => {
  it("needs a newer version, whatever the rest of its archive", async () => {
    for (const change of [withComment, withMoreAfter]) {
      expect(await codes(change(archive(99))), change.name).toEqual([
        "newer-version",
        "newer-version",
      ]);
    }
  });

  it("is damaged as before when its manifest does not ask for a newer reader", async () => {
    for (const change of [withComment, withMoreAfter]) {
      const got = await codes(change(archive(1)));
      expect(got, change.name).not.toContain("newer-version");
      expect(got[0], change.name).toBe(got[1]);
    }
  });

  it("is not taken for a newer Galatsa file without Galatsa's mimetype first", async () => {
    expect(await codes(withComment(archive(99, "application/zip")))).not.toContain(
      "newer-version",
    );
  });

  it("is not taken for a newer one when its manifest fails its checksum", async () => {
    const bytes = withComment(archive(99));
    // The manifest's CRC-32 in its local header, made wrong.
    const view = new DataView(bytes.buffer);
    const manifestHeader = 30 + "mimetype".length + MIMETYPE.length;
    view.setUint32(
      manifestHeader + 14,
      view.getUint32(manifestHeader + 14, true) ^ 1,
      true,
    );
    expect(await codes(bytes)).not.toContain("newer-version");
  });

  it("in the form Galatsa writes, is read, or refused as needing a newer version, as before", async () => {
    expect(await codes(archive(99))).toEqual(["newer-version", "newer-version"]);
    expect(await codes(archive(1))).not.toContain("newer-version");
  });

  it("begins, as the writer writes it, with mimetype and manifest.json at their fixed places", () => {
    const bytes = writeGalatsaFile(
      buildSampleDocument(new Y.Doc(), 1),
      () => undefined,
    ).bytes;
    const leading = readLeadingEntries(bytes, 2, 64 * 1024);
    expect(leading.map((entry) => entry.name)).toEqual(["mimetype", "manifest.json"]);
    expect(JSON.parse(fromUtf8(leading[1]!.bytes))).toMatchObject({
      format: "galatsa",
      minReaderVersion: 1,
    });
  });
});
