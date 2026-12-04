// SPDX-License-Identifier: GPL-3.0-or-later

// The chart tool, in the toolbar's Insert menu (docs/adr/0047): a drag draws
// the chart's box, a click makes a chart of the default size; either is one
// undo step. The new chart is selected, so its data sheet shows, and the
// tool goes back to the default one. The chart goes into the frame the drag
// starts in, worked out in that frame's space, so it is exact at any zoom.

import type { ElementId, Point } from "@galatsa/core";
import type { ToolDefinition, ToolPointerEvent } from "@galatsa/extension-api/editing";
import { drawingParent, pointIn } from "@galatsa/extension-select";
import { scaleAt } from "@galatsa/extension-text";
import { chartLabel } from "./view.ts";

/** A drag shorter than this many screen pixels counts as a click. */
const CLICK_SLOP = 3;
const ACCENT = "#2563eb";

interface Draw {
  readonly start: ToolPointerEvent;
  readonly parent: ElementId | null;
  readonly from: Point;
  to: Point;
  moved: boolean;
}

export function chartTool(insertCommand: string): ToolDefinition {
  return {
    name: "chart",
    label: chartLabel("tool"),
    icon: "chart",
    quick: true,
    group: "insert",
    insert: true,
    cursor: "crosshair",
    commands: [insertCommand],
    start(session) {
      const services = () => session.environment().services;
      const zoom = (): number => {
        const z = services().camera.get().zoom;
        return Number.isFinite(z) && z > 0 ? z : 1;
      };
      let draw: Draw | null = null;
      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const env = session.environment();
          const parent = drawingParent(env.doc, env.services, event);
          const from = pointIn(env.services.scene, event, parent);
          draw = { start: event, parent, from, to: from, moved: false };
        },
        pointerMove(event) {
          if (draw === null) return;
          draw.to = pointIn(services().scene, event, draw.parent);
          draw.moved ||=
            Math.hypot(
              event.screen.x - draw.start.screen.x,
              event.screen.y - draw.start.screen.y,
            ) > CLICK_SLOP;
          session.requestOverlay();
        },
        pointerUp() {
          if (draw === null) return;
          const d = draw;
          draw = null;
          session.requestOverlay();
          const w = Math.abs(d.to.x - d.from.x);
          const h = Math.abs(d.to.y - d.from.y);
          const box =
            d.moved && w > 0 && h > 0
              ? { x: Math.min(d.from.x, d.to.x), y: Math.min(d.from.y, d.to.y), w, h }
              : { x: d.from.x, y: d.from.y };
          const outcome = session.run<ElementId>(insertCommand, {
            ...box,
            scale: scaleAt(zoom()),
            parent: d.parent,
          });
          if (outcome.ok) services().selection.set([outcome.value]);
          session.done();
        },
        pointerCancel() {
          draw = null;
          session.requestOverlay();
        },
        keyDown(event) {
          if (event.key !== "Escape") return false;
          if (draw !== null) {
            draw = null;
            session.requestOverlay();
          } else session.done();
          return true;
        },
        drawOverlay(ctx, inSpace) {
          const d = draw;
          if (d === null || !d.moved) return;
          const c = inSpace?.(d.parent) ?? ctx;
          const px = 1 / (c.scale > 0 ? c.scale : 1);
          const path = c.createPath();
          path.rect(
            Math.min(d.from.x, d.to.x),
            Math.min(d.from.y, d.to.y),
            Math.abs(d.to.x - d.from.x),
            Math.abs(d.to.y - d.from.y),
          );
          c.stroke(path, { color: ACCENT, width: px, dash: [4 * px, 3 * px] });
        },
        stop() {
          draw = null;
        },
      };
    },
  };
}
