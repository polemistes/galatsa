// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with what F3-08 adds to text
// (docs/adr/0057): underlined characters, text styles the user added (one
// removed), with a text that uses each, and links on characters and on a
// whole element. A file for sharing has no stop that was removed, nor a
// reference to one. The format needs nothing new
// for them: attributes of shared text and settings are kept as they are
// (docs/adr/0001).

import { buildSampleDocument } from "@galatsa/core/testing";
import {
  addElement,
  addStop,
  dataMap,
  edit,
  removeStop,
  setExt,
  setSetting,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

/** Saves and opens, checks that the document and a second save are the same. */
async function roundTrip(doc: Y.Doc) {
  const bytes = writeFile(doc, () => undefined).bytes;
  const read = await readGalatsaFile(bytes);
  expect(read.snapshot).toEqual(toSnapshot(doc));
  expect(read.mergeIdentityKept).toBe(true);
  const again = readZip(writeFile(read.doc, () => undefined).bytes);
  const first = readZip(bytes);
  expect(again.get("document.json")).toEqual(first.get("document.json"));
  expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  return read;
}

describe("text formats", () => {
  it("keeps underlined characters", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    addElement(doc, {
      id: "words",
      type: "galatsa.text/text",
      x: 0,
      y: 0,
      size: { w: 600, h: 40 },
      data: {
        text: { $y: "text", delta: [{ insert: "Some words\n" }] },
        style: "body",
        scale: 1,
      },
    });
    edit(doc, () => {
      const text = dataMap(doc, "words").get("text") as Y.Text;
      text.format(5, 5, { underline: true });
    });
    const read = await roundTrip(doc);
    expect(read.snapshot.elements["words"]!.data["text"]).toEqual({
      $y: "text",
      delta: [
        { insert: "Some " },
        { insert: "words", attributes: { underline: true } },
        { insert: "\n" },
      ],
    });
  });

  it("keeps the styles the user added, removed ones too, and the texts that use them", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 1);
    const style = (id: string, key: string, value: unknown) =>
      setSetting(doc, `galatsa.text.style.${id}.${key}`, value as never);
    style("squote12345", "name", "Quote");
    style("squote12345", "order", 0);
    style("squote12345", "fontSize", 30);
    style("squote12345", "italic", true);
    style("sgone123456", "name", "Gone");
    style("sgone123456", "order", 1);
    style("sgone123456", "removed", true);
    style("title", "name", "Heading");
    for (const [id, name] of [
      ["quoted", "squote12345"],
      ["old", "sgone123456"],
    ] as const)
      addElement(doc, {
        id,
        type: "galatsa.text/text",
        x: 0,
        y: 0,
        size: { w: 600, h: 40 },
        data: {
          text: { $y: "text", delta: [{ insert: "Words\n" }] },
          style: name,
          scale: 1,
        },
      });
    const read = await roundTrip(doc);
    expect(read.snapshot.settings["galatsa.text.style.squote12345.name"]).toBe("Quote");
    expect(read.snapshot.settings["galatsa.text.style.sgone123456.removed"]).toBe(true);
    expect(read.snapshot.settings["galatsa.text.style.title.name"]).toBe("Heading");
    expect(read.snapshot.elements["quoted"]!.data["style"]).toBe("squote12345");
  });

  it("keeps links on characters and on whole elements; sharing drops removed stops", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 1);
    const kept = addStop(doc, { view: { kind: "overview", padding: 0 }, name: "Kept" });
    const gone = addStop(doc, { view: { kind: "overview", padding: 0 }, name: "Gone" });
    addElement(doc, {
      id: "words",
      type: "galatsa.text/text",
      x: 0,
      y: 0,
      size: { w: 600, h: 40 },
      refs: [kept, gone],
      data: {
        text: {
          $y: "text",
          delta: [
            {
              insert: "web",
              attributes: { link: { url: "https://example.com" }, underline: true },
            },
            { insert: " " },
            { insert: "kept", attributes: { link: { stop: kept }, underline: true } },
            { insert: " " },
            { insert: "gone", attributes: { link: { stop: gone }, underline: true } },
            { insert: "\n" },
          ],
        },
        style: "body",
        scale: 1,
      },
    });
    setExt(doc, "words", "core.link", { url: "mailto:someone@example.com" });
    const read = await roundTrip(doc);
    const words = read.snapshot.elements["words"]!;
    expect(words.ext["core.link"]).toEqual({ url: "mailto:someone@example.com" });
    expect((words.data["text"] as { delta: unknown[] }).delta[2]).toEqual({
      insert: "kept",
      attributes: { link: { stop: kept }, underline: true },
    });
    expect(words.refs).toEqual([kept, gone].sort());
    removeStop(doc, gone);
    const shared = await readGalatsaFile(
      writeFile(doc, () => undefined, { forSharing: true }).bytes,
    );
    expect(Object.keys(shared.snapshot.stops)).not.toContain(gone);
    expect(shared.snapshot.elements["words"]!.refs).toEqual([kept]);
  });
});
