// SPDX-License-Identifier: GPL-3.0-or-later

// Reading archives other programs wrote (openForeignZip): what Office
// programs do differently from Galatsa files is read, and what guards
// against hostile archives holds as for Galatsa files.

import { strFromU8, strToU8, Zip, ZipDeflate, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { FileFormatError } from "./errors.ts";
import { openForeignZip } from "./zip.ts";

const text = (bytes: Uint8Array | null) => (bytes === null ? null : strFromU8(bytes));

/** An archive written as a stream: sizes and checksums after each entry's data. */
function streamed(files: { [name: string]: string }): Uint8Array {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const [name, content] of Object.entries(files)) {
    const entry = new ZipDeflate(name, { level: 6 });
    zip.add(entry);
    entry.push(strToU8(content), true);
  }
  zip.end();
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function reason(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof FileFormatError) return error.code;
    throw error;
  }
  return "read";
}

describe("openForeignZip", () => {
  it("reads an archive with its parts, inflating each when asked", () => {
    const zip = openForeignZip(
      zipSync({ "a.xml": strToU8("<a/>"), "dir/b.xml": strToU8("<b>æøå</b>") }),
    );
    expect([...zip.names].sort()).toEqual(["a.xml", "dir/b.xml"]);
    expect(text(zip.read("dir/b.xml"))).toBe("<b>æøå</b>");
    expect(zip.read("missing.xml")).toBeNull();
  });

  it("reads an archive whose sizes follow each entry's data, as Office programs write them", () => {
    const zip = openForeignZip(
      streamed({ "[Content_Types].xml": "<Types/>", "ppt/x.xml": "x" }),
    );
    expect(text(zip.read("[Content_Types].xml"))).toBe("<Types/>");
    expect(text(zip.read("ppt/x.xml"))).toBe("x");
  });

  it("reads an archive with a comment", () => {
    const zip = openForeignZip(
      zipSync({ "a.xml": strToU8("a") }, { comment: "made elsewhere" }),
    );
    expect(text(zip.read("a.xml"))).toBe("a");
  });

  it("refuses an entry with an unsafe name", () => {
    expect(reason(() => openForeignZip(zipSync({ "../evil.xml": strToU8("x") })))).toBe(
      "damaged",
    );
    expect(reason(() => openForeignZip(zipSync({ "a//b.xml": strToU8("x") })))).toBe(
      "damaged",
    );
  });

  it("refuses entries that share bytes", () => {
    const bytes = zipSync({ "a.xml": strToU8("a"), "b.xml": strToU8("b") }, { level: 0 });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The second directory entry is pointed at the first entry's local header.
    const end = bytes.length - 22;
    const cd = view.getUint32(end + 16, true);
    const second =
      cd + 46 + view.getUint16(cd + 28, true) + view.getUint16(cd + 30, true);
    view.setUint32(second + 42, 0, true);
    expect(reason(() => openForeignZip(bytes))).toBe("damaged");
  });

  it("gives null for a part past the limit of what is inflated in all", () => {
    const big = "x".repeat(10_000);
    const zip = openForeignZip(
      zipSync({ "a.xml": strToU8(big), "b.xml": strToU8(big) }),
      {
        maxInflatedSize: 15_000,
        maxEntries: 10,
      },
    );
    expect(zip.read("a.xml")?.length).toBe(10_000);
    expect(zip.read("b.xml")).toBeNull();
  });

  it("gives null for a damaged part, and reads the others", () => {
    const bytes = zipSync(
      { "a.xml": strToU8("aaaa"), "b.xml": strToU8("bbbb") },
      { level: 0 },
    );
    const at = strFromU8(bytes, true).indexOf("aaaa");
    bytes[at] = 0x7a;
    const zip = openForeignZip(bytes);
    expect(zip.read("a.xml")).toBeNull();
    expect(text(zip.read("b.xml"))).toBe("bbbb");
  });

  it("refuses an encrypted archive, too many entries, and what is not an archive", () => {
    const bytes = zipSync({ "a.xml": strToU8("a") });
    const view = new DataView(bytes.buffer);
    const cd = view.getUint32(bytes.length - 22 + 16, true);
    view.setUint16(cd + 8, view.getUint16(cd + 8, true) | 1, true);
    expect(reason(() => openForeignZip(bytes))).toBe("unsupported");
    expect(
      reason(() =>
        openForeignZip(zipSync({ a: strToU8("a"), b: strToU8("b") }), {
          maxInflatedSize: 100,
          maxEntries: 1,
        }),
      ),
    ).toBe("too-large");
    expect(
      reason(() => openForeignZip(strToU8("not an archive at all, just text"))),
    ).toBe("not-zip");
  });
});
