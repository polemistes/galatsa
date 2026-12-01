// SPDX-License-Identifier: GPL-3.0-or-later

// Element types that read the document's settings (docs/adr/0023): the
// renderer hands them the settings of its scene, in a frame on screen and in
// a thumbnail, and gives the height of laid out text for fitting a box.

import {
  EXTENSION_API_VERSION,
  ViewHost,
  defineElementView,
  defineViewExtension,
  type Label,
  type TextContent,
} from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { CanvasRenderer } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, record, RecordingContext } from "./test-support.ts";
import { DEFAULT_FAMILIES, estimateMeasurer, LayoutCache, layoutText } from "./text.ts";

function host(): ViewHost {
  const h = new ViewHost();
  const problems = h.load([
    defineViewExtension({
      id: "test",
      version: "0.0.0",
      api: EXTENSION_API_VERSION,
      elementTypes: [
        defineElementView<{ color: string }>({
          name: "themed",
          label: "common:test" as Label,
          typeVersion: 1,
          settings: ["test.theme."],
          read: (_data, _v, _report, settings) => {
            const value = settings?.("test.theme.color");
            return { color: typeof value === "string" ? value : "#000000" };
          },
          draw(model, ctx, b) {
            const p = ctx.createPath();
            p.rect(0, 0, b.w, b.h);
            ctx.fill(p, model.color);
          },
        }),
      ],
    }),
  ]);
  expect(problems).toEqual([]);
  return h;
}

describe("the document's settings", () => {
  const elements = record([["a", box("test/themed", 0, 0, 100, 100)]]);

  function fills(settings: Record<string, string>): unknown[] {
    const renderer = new CanvasRenderer({ host: host(), measurer: estimateMeasurer });
    const ctx = new RecordingContext();
    renderer.attach(ctx, { width: 200, height: 200, devicePixelRatio: 1 });
    renderer.setScene(sceneFromSnapshot({ elements, settings }));
    renderer.setCamera({ space: null, cx: 50, cy: 50, zoom: 1 });
    renderer.render();
    return ctx.named("set fillStyle").map((c) => c.args[0]);
  }

  it("are read by the element types that say so", () => {
    expect(fills({ "test.theme.color": "#ff0000" })).toContain("#ff0000");
    expect(fills({})).toContain("#000000");
  });

  it("give the height of text laid out in a style at a width", () => {
    const renderer = new CanvasRenderer({ host: host(), measurer: estimateMeasurer });
    const style = {
      fontFamily: "sans",
      fontSize: 10,
      color: "#000",
      align: "left",
    } as const;
    // The estimate: 5.5 units per character at size 10; lines of 12.
    expect(renderer.textHeight("aaa bbb ccc", style, 1000)).toEqual({
      height: 12,
      provisional: false,
    });
    expect(renderer.textHeight("aaa bbb ccc", style, 40).height).toBeGreaterThan(12);
    expect(renderer.textHeight("x", { ...style, fontSize: 0 }, 40).height).toBe(0);
    // Kept for drawing: the layout is in the cache.
    expect(renderer.textLayoutCount).toBe(2);
  });
});

describe("the layout cache", () => {
  const style = {
    fontFamily: "sans",
    fontSize: 10,
    color: "#000",
    align: "left",
  } as const;
  const content = (): TextContent => ({ $y: "text", delta: [{ insert: "a b c\n" }] });

  it("finds a layout made for another object with the same text", () => {
    const cache = new LayoutCache();
    let made = 0;
    const make = () => {
      made++;
      return layoutText(estimateMeasurer, DEFAULT_FAMILIES, content(), style, 100);
    };
    const first = cache.get(content(), style, 100, make);
    const second = cache.get(content(), style, 100, make, "t");
    expect(made).toBe(1);
    expect(second.lines).toBe(first.lines);
    // Another text is laid out.
    cache.get({ $y: "text", delta: [{ insert: "other\n" }] }, style, 100, make);
    expect(made).toBe(2);
  });

  it("serves another colour without laying the text out again", () => {
    const cache = new LayoutCache();
    let made = 0;
    const make = () => {
      made++;
      return layoutText(estimateMeasurer, DEFAULT_FAMILIES, "a b", style, 100);
    };
    const text = content();
    const black = cache.get(text, style, 100, make);
    const red = cache.get(text, { ...style, color: "#ff0000" }, 100, make);
    expect(made).toBe(1);
    expect(red.color).toBe("#ff0000");
    expect(red.lines).toBe(black.lines);
    // Fragments without a colour of their own take the layout's.
    expect(red.lines[0]!.fragments[0]!.color).toBeNull();
  });
});
