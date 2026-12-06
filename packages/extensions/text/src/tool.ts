// SPDX-License-Identifier: GPL-3.0-or-later

// The text tool (docs/adr/0011-text.md,
// docs/adr/0052-text-toolbar-and-drawn-boxes.md). A click makes a text box of
// the usual width there, its first line centred on the pointer, as tall as
// its text. A drag draws the box: it gets the width drawn, and the height
// drawn is its least height, so that it grows downwards when the text needs
// more. Either way the box is made when the button is let go, and its text
// is edited at once; a press that turns out to be the first finger of a
// pinch makes nothing.

import type { ElementId, Point } from "@galatsa/core";
import {
  documentSettings,
  type ToolDefinition,
  type ToolPointerEvent,
} from "@galatsa/extension-api/editing";
import { contextIn, drawingParent, pointIn } from "@galatsa/extension-select";
import type { InsertTextArgs } from "./index.ts";
import { TEXT_EXTENSION, readStyle, scaleAt, textLabel } from "./view.ts";

/** A drag shorter than this many screen pixels is a click. */
export const CLICK_SLOP = 3;
/**
 * A box drawn narrower than this many font sizes gets the usual width: a
 * drag straight down says how tall, not that the lines should hold a word each.
 */
export const MIN_DRAWN_WIDTH = 2;

const INSERT = `${TEXT_EXTENSION}/insert`;
const ACCENT = "#2563eb";

interface Draw {
  readonly start: ToolPointerEvent;
  current: ToolPointerEvent;
  /** The frame the text goes into, or the canvas. */
  readonly parent: ElementId | null;
  /** The press and the pointer, in the parent's space. */
  readonly from: Point;
  to: Point;
}

function moved(d: Draw): number {
  return Math.hypot(
    d.current.screen.x - d.start.screen.x,
    d.current.screen.y - d.start.screen.y,
  );
}

export const textTool: ToolDefinition = {
  name: "text",
  label: textLabel("tool"),
  description: textLabel("tool.description"),
  shortcuts: ["t"],
  quick: true,
  group: "insert",
  cursor: "text",
  start(session) {
    let draw: Draw | null = null;

    const follow = (d: Draw, event: ToolPointerEvent): void => {
      d.current = event;
      d.to = pointIn(session.environment().services.scene, event, d.parent);
      session.requestOverlay();
    };

    const reset = (): void => {
      if (draw === null) return;
      draw = null;
      session.requestOverlay();
    };

    return {
      pointerDown(event) {
        if (event.button !== 0) return;
        const env = session.environment();
        // Into the frame on top under the press that can take it, or the canvas.
        const parent = drawingParent(env.doc, env.services, event);
        const from = pointIn(env.services.scene, event, parent);
        draw = { start: event, current: event, parent, from, to: from };
      },
      pointerMove(event) {
        if (draw !== null) follow(draw, event);
      },
      pointerUp(event) {
        const d = draw;
        if (d === null) return;
        follow(d, event);
        reset();
        const env = session.environment();
        const scale = scaleAt(env.services.camera.get().zoom);
        let args: InsertTextArgs;
        if (moved(d) <= CLICK_SLOP) {
          args = { x: d.from.x, firstLineY: d.from.y, scale, parent: d.parent };
        } else {
          const fontSize = readStyle(documentSettings(env), "body").fontSize * scale;
          const w = Math.abs(d.to.x - d.from.x);
          const h = Math.abs(d.to.y - d.from.y);
          args = {
            x: Math.min(d.from.x, d.to.x),
            y: Math.min(d.from.y, d.to.y),
            ...(w >= MIN_DRAWN_WIDTH * fontSize ? { w } : {}),
            ...(h > 0 ? { h } : {}),
            scale,
            parent: d.parent,
          };
        }
        const outcome = session.run<ElementId>(INSERT, args);
        if (outcome.ok) session.editText(outcome.value);
        session.done();
      },
      pointerCancel: reset,
      keyDown(event) {
        if (event.key !== "Escape" || draw === null) return false;
        reset();
        return true;
      },
      drawOverlay(ctx, inSpace) {
        const d = draw;
        if (d === null || moved(d) <= CLICK_SLOP) return;
        const zoom = session.environment().services.camera.get().zoom;
        const px = zoom > 0 && Number.isFinite(zoom) ? 1 / zoom : 1;
        const scene = session.environment().services.scene;
        contextIn(ctx, inSpace, scene, d.parent, (c) => {
          const path = c.createPath();
          path.rect(
            Math.min(d.from.x, d.to.x),
            Math.min(d.from.y, d.to.y),
            Math.abs(d.to.x - d.from.x),
            Math.abs(d.to.y - d.from.y),
          );
          c.stroke(path, { color: ACCENT, width: px, dash: [4 * px, 3 * px] });
        });
      },
      stop: reset,
    };
  },
};
