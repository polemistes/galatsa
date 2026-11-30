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
} from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { CanvasRenderer } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, record, RecordingContext } from "./test-support.ts";
import { estimateMeasurer } from "./text.ts";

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
    expect(renderer.textHeight("aaa bbb ccc", style, 1000)).toBeCloseTo(12);
    expect(renderer.textHeight("aaa bbb ccc", style, 40)).toBeGreaterThan(12);
    expect(renderer.textHeight("x", { ...style, fontSize: 0 }, 40)).toBe(0);
  });
});
