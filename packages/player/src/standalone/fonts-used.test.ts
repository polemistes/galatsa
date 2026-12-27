// SPDX-License-Identifier: GPL-3.0-or-later

// Which faces and characters a presentation's text needs (fonts-used.ts),
// and the page's frame and comment for an exporter (embed.ts).

import type { AssetId, DocumentSnapshot, Element } from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  ViewHost,
  defineElementView,
  defineViewExtension,
} from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { htmlComment, pageFrame, playerPage } from "./embed.ts";
import { fontsUsed } from "./fonts-used.ts";
import { HOSTILE_TEXT, samples } from "./samples.ts";

function textElement(
  delta: readonly unknown[],
  style: string,
  more: Record<string, unknown> = {},
): Element {
  return {
    type: "galatsa.text/text",
    typeVersion: 1,
    parent: null,
    order: "a0",
    pos: { x: 0, y: 0, space: null },
    rebase: null,
    name: "",
    locked: false,
    rev: { s: 1 },
    deleted: {},
    dissolved: false,
    purged: false,
    refs: [],
    ext: {},
    data: { text: { $y: "text", delta }, style, ...more },
    size: { w: 400, h: 100 },
    rot: 0,
  } as unknown as Element;
}

function doc(elements: Record<string, Element>, settings = {}): DocumentSnapshot {
  return {
    schemaVersion: 1,
    minReaderVersion: 1,
    id: "d",
    title: "",
    settings,
    elements,
    stops: {},
    routes: {},
    assets: {},
  } as DocumentSnapshot;
}

describe("fontsUsed", () => {
  it("gives each face the characters drawn in it, from the runs and the styles", async () => {
    const used = await fontsUsed(
      doc({
        a: textElement(
          [
            { insert: "Hei " },
            { insert: "fet", attributes: { bold: true } },
            { insert: " og " },
            { insert: "skrå", attributes: { italic: true } },
            { insert: " αβγ\n" },
          ],
          "body",
        ),
        b: textElement([{ insert: "Tittel\n" }], "title"),
      }),
    );
    const face = (weight: string, style: string) =>
      used.find(
        (u) => u.family === "Noto Sans" && u.weight === weight && u.style === style,
      )?.text ?? "";
    expect(used.every((u) => u.family === "Noto Sans")).toBe(true);
    expect(face("400", "normal")).toContain("H");
    expect(face("400", "normal")).toContain("α");
    expect(face("400", "normal")).not.toContain("\n");
    expect(face("400", "normal")).not.toContain("f");
    expect(face("700", "normal")).toContain("f");
    // The title style is bold.
    expect(face("700", "normal")).toContain("T");
    expect(face("400", "italic")).toBe("krså");
    // Once each, in code point order.
    const text = face("400", "normal");
    expect([...text].sort().join("")).toBe(text);
    expect(new Set(text).size).toBe(text.length);
  });

  it("follows the family a text sets, and counts list markers", async () => {
    const used = await fontsUsed(
      doc({
        a: textElement(
          [{ insert: "Punkt" }, { insert: "\n", attributes: { list: "bullet" } }],
          "body",
          { fontFamily: "serif" },
        ),
        m: textElement([{ insert: "kode\n" }], "body", { fontFamily: "mono" }),
      }),
    );
    const serif = used.find((u) => u.family === "Noto Serif");
    expect(serif?.text).toContain("•");
    expect(serif?.text).toContain("P");
    expect(used.find((u) => u.family === "Noto Sans Mono")?.text).toBe("deko");
  });

  it("asks a type for the words that are in its assets, until it has read them", async () => {
    // Its words are in two assets, the second named by the first: a map's names are in its data.
    const decoder = {
      decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
      bytes: () => 1,
    };
    const signs = defineElementView<string>({
      name: "sign",
      label: "common:cancel",
      typeVersion: 1,
      read: (data) => String((data as { asset?: unknown }).asset),
      draw() {},
      texts(asset, _box, { decoded }) {
        const first = decoded(asset as AssetId, decoder);
        if (first.state !== "ready") return [];
        const second = decoded(first.value as AssetId, decoder);
        if (second.state !== "ready") return [];
        const style = { fontFamily: "serif", fontSize: 1, color: "#000000" };
        return [
          { content: second.value, style: { ...style, align: "left", bold: true } },
        ];
      },
    });
    const host = new ViewHost();
    const problems = host.load([
      defineViewExtension({
        id: "test.signs",
        version: "0.0.0",
        api: EXTENSION_API_VERSION,
        messages: [],
        elementTypes: [signs],
      }),
    ]);
    expect(problems).toEqual([]);
    const files: Record<string, string> = { one: "two", two: "Київ Ελλάδα" };
    const asked: string[] = [];
    const sign = { ...textElement([], "body"), type: "test.signs/sign" } as Element;
    const of = (asset: string) =>
      fontsUsed(doc({ a: { ...sign, data: { asset } } as Element }), {
        host,
        bytes: async (id) => {
          asked.push(id);
          return id in files ? new TextEncoder().encode(files[id]) : undefined;
        },
      });
    expect(await of("one")).toEqual([
      {
        family: "Noto Serif",
        weight: "700",
        style: "normal",
        text: [...new Set("Київ Ελλάδα")].sort().join(""),
      },
    ]);
    expect(asked).toEqual(["one", "two"]);
    // What cannot be read has no words, and holds nothing up.
    expect(await of("gone")).toEqual([]);
  });

  it("has the letters of a place's name that is too small to be drawn at the size it has", async () => {
    const data = {
      text: { $y: "text", delta: [{ insert: "Ås\n" }] },
      scale: 0.001,
    };
    const place = { ...textElement([], "body"), type: "galatsa.map/place", data };
    expect(await fontsUsed(doc({ a: place as Element }))).toEqual([
      { family: "Noto Sans", weight: "400", style: "normal", text: "sÅ" },
    ]);
  });

  it("has the letters of the name in the middle of an area", async () => {
    const data = {
      kind: "path",
      text: { $y: "text", delta: [{ insert: "Ås\n" }] },
      textScale: 0.001,
    };
    const area = { ...textElement([], "body"), type: "galatsa.shape/shape", data };
    expect(await fontsUsed(doc({ a: area as Element }))).toEqual([
      { family: "Noto Sans", weight: "400", style: "normal", text: "sÅ" },
    ]);
  });

  it("finds nothing where there is no text, and the samples' text where there is", async () => {
    expect(await fontsUsed(samples()["empty"]!)).toEqual([]);
    const hostile = await fontsUsed(samples()["hostile"]!);
    expect(hostile.map((u) => u.text).join("")).toContain("<");
    const main = await fontsUsed(samples()["main"]!);
    expect(main.length).toBeGreaterThan(0);
  });
});

describe("the page for an exporter", () => {
  it("writes a comment, and refuses text that would end it", () => {
    expect(htmlComment(" a -- b ")).toBe("<!-- a -- b -->");
    for (const bad of ["a --> b", "a --!> b", "<!-- a", ">a", "->a", "a <!-"])
      expect(() => htmlComment(bad), bad).toThrow();
  });

  it("gives the same page in a frame as whole", async () => {
    const parts = { title: HOSTILE_TEXT, script: "1", head: htmlComment(" x ") };
    const frame = await pageFrame(parts);
    const whole = await playerPage({ ...parts, data: "<d>", parts: ["<p0>", "<p1>"] });
    expect(whole).toBe(`${frame.start}<d>\n<p0>\n<p1>${frame.end}`);
    expect(frame.start).toContain("<!-- x -->");
    expect(frame.start.endsWith("<body>\n")).toBe(true);
  });
});
