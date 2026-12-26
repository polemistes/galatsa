// SPDX-License-Identifier: GPL-3.0-or-later

// The text of the slide shown, for screen readers (mirror.ts): what is in
// the slide and shown there, in reading order, from the element types that
// say what text they show.

import { FRAME_TYPE, stopRegion, type ElementId, type Region } from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  ViewHost,
  defineElementView,
  defineViewExtension,
} from "@galatsa/extension-api";
import { shapeViewExtension } from "@galatsa/extension-shape/view";
import { textViewExtension } from "@galatsa/extension-text/view";
import { sceneFromSnapshot } from "@galatsa/renderer";
import { describe, expect, it } from "vitest";
import { slideTexts, type MirrorSource } from "./mirror.ts";
import { sourceFromSnapshot } from "./model.ts";
import { mainSample, SAMPLE_NAMES } from "./standalone/samples.ts";

const host = new ViewHost();
host.load([textViewExtension, shapeViewExtension]);

function setUp(document = mainSample()): {
  source: MirrorSource;
  region: (stop: string) => Region;
} {
  const player = sourceFromSnapshot(document);
  const scene = sceneFromSnapshot(document);
  return {
    source: { resolver: player.resolver, element: (id) => scene.element(id) },
    region: (stop) => stopRegion(document, player.resolver, stop)!,
  };
}

const none: ReadonlySet<ElementId> = new Set();

describe("an element whose words are not in its data", () => {
  it("is asked with its name, else that of its frame", () => {
    const words = new ViewHost();
    words.load([
      defineViewExtension({
        id: "test.words",
        version: "0.1.0",
        api: EXTENSION_API_VERSION,
        elementTypes: [
          defineElementView<null>({
            name: "word",
            label: "common:a",
            typeVersion: 1,
            read: () => null,
            draw: () => {},
            text: (_model, about) => {
              const read = about!.decoded("sha256-x", {
                decode: () => 1,
                bytes: () => 1,
              });
              return `${about!.name}: ${read.state}`;
            },
          }),
        ],
      }),
    ]);
    const sample = mainSample();
    const [text] = Object.values(sample.elements).filter((e) => "size" in e);
    const at = (type: string, name: string, parent: string | null, y: number) => ({
      ...text!,
      type,
      name,
      parent,
      pos: { x: 10, y, space: parent },
      size: { w: 10, h: 10 },
    });
    const document = {
      ...sample,
      elements: {
        frame: { ...at(FRAME_TYPE, "Frame", null, 0), pos: { x: 0, y: 0, space: null } },
        one: at("test.words/word", "", "frame", 10),
        two: at("test.words/word", "Own", "frame", 60),
      },
    } as typeof sample;
    const player = sourceFromSnapshot(document);
    const scene = sceneFromSnapshot(document);
    const source: MirrorSource = {
      resolver: player.resolver,
      element: (id) => scene.element(id),
      nameOf: (id) => player.nameOf!(id),
      about: { decoded: () => ({ state: "loading" }), t: (label) => label },
    };
    const region = { space: null, rect: { x: 0, y: 0, w: 100, h: 100 } };
    expect(slideTexts(source, words, region, none)).toEqual([
      "Frame: loading",
      "Own: loading",
    ]);
  });
});

describe("the text of the slide shown", () => {
  it("is every text in the slide, from the top", () => {
    const { source, region } = setUp();
    const texts = slideTexts(source, host, region("s1"), none);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toBe(SAMPLE_NAMES.title);
    expect(texts[1]).toMatch(/^Norsk: blåbærsyltetøy.*καλημέρα\.$/);
    // Another slide shows another text; shapes show none.
    expect(slideTexts(source, host, region("s2"), none)).toEqual([
      "Elementer ett om gangen",
    ]);
  });

  it("leaves out what the slide hides, and what is inside a hidden frame", () => {
    const { source, region } = setUp();
    expect(slideTexts(source, host, region("s1"), new Set(["ta"]))).toHaveLength(1);
    expect(slideTexts(source, host, region("s1"), new Set(["fa"]))).toEqual([]);
  });

  it("reads one line from left to right, and lines from the top", () => {
    const document = mainSample();
    const at = (id: string, x: number, y: number): void => {
      const element = document.elements[id]!;
      document.elements[id] = { ...element, pos: { ...element.pos, x, y } };
    };
    // The body text to the left of the title, a little higher: one line.
    at("tb", 100, 70);
    at("ta", 800, 80);
    const { source, region } = setUp(document);
    const texts = slideTexts(source, host, region("s1"), none);
    expect(texts[0]).toMatch(/^Norsk/);
    expect(texts[1]).toBe(SAMPLE_NAMES.title);
    // Far below it: after it.
    at("tb", 100, 700);
    const lower = setUp(document);
    expect(slideTexts(lower.source, host, lower.region("s1"), none)[1]).toMatch(/^Norsk/);
  });

  it("leaves out text whose middle is outside the slide", () => {
    const document = mainSample();
    const element = document.elements["tb"]!;
    document.elements["tb"] = { ...element, pos: { ...element.pos, x: 1400, y: 300 } };
    const { source, region } = setUp(document);
    expect(slideTexts(source, host, region("s1"), none)).toEqual([SAMPLE_NAMES.title]);
  });
});
