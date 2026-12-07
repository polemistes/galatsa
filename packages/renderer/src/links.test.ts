// SPDX-License-Identifier: GPL-3.0-or-later

// Links in drawn text (docs/adr/0057): linked characters are kept apart as
// runs and fragments, the screen's last frame keeps where it drew them, and
// `linkAt` finds the link under a point, with the element there, also in a
// turned element and at another device pixel ratio. Addresses that are not
// http, https or mailto are no links.

import type { Element } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { parseRichText } from "./rich-text.ts";
import { CanvasRenderer } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, RECT, RecordingContext, record, TEXT, testHost } from "./test-support.ts";
import { DEFAULT_FAMILIES, estimateMeasurer, layoutText } from "./text.ts";

const LINKED = {
  $y: "text" as const,
  delta: [
    { insert: "Go " },
    { insert: "here", attributes: { link: { url: "https://example.com" } } },
    { insert: " or " },
    { insert: "there", attributes: { link: { stop: "s1" } } },
    { insert: " not", attributes: { link: { url: "javascript:alert(1)" } } },
    { insert: "\n" },
  ],
};

function setup(elements: ReturnType<typeof record>, dpr = 1) {
  const { host } = testHost();
  const renderer = new CanvasRenderer({ host });
  renderer.attach(new RecordingContext(), {
    width: 400,
    height: 300,
    devicePixelRatio: dpr,
  });
  renderer.setScene(sceneFromSnapshot({ elements }));
  renderer.setCamera({ space: null, cx: 200, cy: 150, zoom: 1 });
  return renderer;
}

describe("links in text", () => {
  it("are runs and fragments of their own; hostile addresses are none", () => {
    const runs = parseRichText(LINKED).paragraphs[0]!.runs;
    expect(runs.map((r) => [r.text, r.link])).toEqual([
      ["Go ", null],
      ["here", { url: "https://example.com" }],
      [" or ", null],
      ["there", { stop: "s1" }],
      [" not", null],
    ]);
    // Two links side by side stay apart.
    const two = parseRichText({
      $y: "text",
      delta: [
        { insert: "a", attributes: { link: { stop: "s1" } } },
        { insert: "b", attributes: { link: { stop: "s2" } } },
      ],
    }).paragraphs[0]!.runs;
    expect(two.map((r) => r.text)).toEqual(["a", "b"]);
    const layout = layoutText(
      estimateMeasurer,
      DEFAULT_FAMILIES,
      LINKED,
      {
        fontFamily: "sans",
        fontSize: 20,
        color: "#000",
        align: "left",
      },
      1000,
    );
    expect(layout.lines[0]!.fragments.map((f) => f.link)).toEqual([
      null,
      { url: "https://example.com" },
      null,
      { stop: "s1" },
      null,
    ]);
  });

  it("are found under a point of the screen after a frame is drawn", () => {
    for (const dpr of [1, 2.5]) {
      const r = setup(
        record([
          ["under", box(RECT, 0, 0, 400, 300)],
          [
            "words",
            { ...box(TEXT, 0, 0, 1000, 40), data: { text: LINKED, size: 20 } } as Element,
          ],
        ]),
        dpr,
      );
      // Before a frame, nothing is known of the text's links.
      expect(r.linkAt(45, 10)).toEqual({ element: "words", link: null });
      r.render();
      const layout = layoutText(
        estimateMeasurer,
        DEFAULT_FAMILIES,
        LINKED,
        {
          fontFamily: "sans",
          fontSize: 20,
          color: "#000",
          align: "left",
        },
        1000,
      );
      const [, here, , there] = layout.lines[0]!.fragments;
      const mid = (f: typeof here) => f!.x + f!.width / 2;
      expect(r.linkAt(mid(here), 10)).toEqual({
        element: "words",
        link: { url: "https://example.com" },
      });
      expect(r.linkAt(mid(there), 10)).toEqual({
        element: "words",
        link: { stop: "s1" },
      });
      expect(r.linkAt(2, 10)).toEqual({ element: "words", link: null });
      // Below the text: the element under it, with no link.
      expect(r.linkAt(mid(here), 200)).toEqual({ element: "under", link: null });
    }
  });

  it("follow a turned element", () => {
    const r = setup(
      record([
        [
          "words",
          {
            ...box(TEXT, 100, 0, 200, 40),
            rot: Math.PI,
            data: {
              text: {
                $y: "text",
                delta: [
                  { insert: "link", attributes: { link: { stop: "s1" } } },
                  { insert: " plain text\n" },
                ],
              },
              size: 20,
            },
          } as Element,
        ],
      ]),
    );
    r.render();
    // Turned half a turn about its centre: its start is at the right.
    expect(r.linkAt(295, 30)).toEqual({ element: "words", link: { stop: "s1" } });
    expect(r.linkAt(105, 30)).toEqual({ element: "words", link: null });
  });

  it("are not taken from an element covered by another", () => {
    const r = setup(
      record([
        [
          "words",
          { ...box(TEXT, 0, 0, 1000, 40), data: { text: LINKED, size: 20 } } as Element,
        ],
        ["over", box(RECT, 0, 0, 400, 300)],
      ]),
    );
    r.render();
    expect(r.linkAt(45, 10)).toEqual({ element: "over", link: null });
  });
});
