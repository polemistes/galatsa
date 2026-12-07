// SPDX-License-Identifier: GPL-3.0-or-later

// The rulers on the page (docs/adr/0060-rulers-guides-and-grid.md): two
// strips over the top and left edges of the canvas, painted from the model
// the editor gives each time it draws (ruler-control.ts). They take no
// pointer events: presses on them reach the canvas, where the editor finds
// them by their place and drags out guides. The numbers of the left ruler
// are turned, so it can stay narrow.

import type { RulerModel } from "./ruler-control.ts";
import { RULER_GUIDE_COLOR } from "./ruler-control.ts";

const BACKGROUND = "#f8fafc";
const EDGE = "#cbd5e1";
const TICK = "#64748b";
const TEXT = "#334155";
const SELECTION = "rgba(37, 99, 235, 0.18)";
const FONT = "10px system-ui, sans-serif";

/** How long a tick is, by its level (small, halfway, numbered), as a share of the ruler. */
const TICK_LENGTH = [0.25, 0.45, 1];

function strip(container: HTMLElement): HTMLCanvasElement {
  const canvas = container.ownerDocument.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "absolute",
    left: "0",
    top: "0",
    pointerEvents: "none",
    display: "none",
    zIndex: "1",
  });
  container.append(canvas);
  return canvas;
}

/**
 * Puts the two rulers over the canvas in `container` (the canvas's surface,
 * positioned) and returns a painter for the editor, and a function that
 * takes them away.
 */
export function mountRulers(container: HTMLElement): {
  paint: (model: RulerModel | null) => void;
  remove: () => void;
} {
  const top = strip(container);
  const left = strip(container);
  left.dataset["ruler"] = "left";
  top.dataset["ruler"] = "top";
  const view = container.ownerDocument.defaultView;

  /** Sizes a strip to `w` × `h` CSS pixels at the screen's density; its context, scaled to CSS pixels. */
  const size = (
    canvas: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
  ): CanvasRenderingContext2D | null => {
    const ratio = view?.devicePixelRatio ?? 1;
    const pw = Math.max(1, Math.round(w * ratio));
    const ph = Math.max(1, Math.round(h * ratio));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    Object.assign(canvas.style, {
      display: "block",
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    const ctx = canvas.getContext("2d");
    if (ctx === null) return null;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return ctx;
  };

  const paint = (model: RulerModel | null): void => {
    if (model === null) {
      top.style.display = "none";
      left.style.display = "none";
      return;
    }
    const width = container.clientWidth;
    const height = container.clientHeight;
    const s = model.size;
    const ctxTop = size(top, 0, 0, width, s);
    const ctxLeft = size(left, 0, s, s, Math.max(0, height - s));
    // Along a ruler: `along` is the place on the canvas's edge; the left
    // ruler starts below the top one, so its places are moved up by `s`.
    const draw = (
      ctx: CanvasRenderingContext2D,
      length: number,
      shift: number,
      horizontal: boolean,
      ticks: RulerModel["top"],
      band: readonly [number, number] | null,
      guides: readonly number[],
    ): void => {
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, horizontal ? length : s, horizontal ? s : length);
      // A stretch across the ruler at a place along it, from `a` to `b` measured from the canvas's side.
      const across = (along: number, a: number, b: number): void => {
        if (horizontal) {
          ctx.moveTo(along, s - a);
          ctx.lineTo(along, s - b);
        } else {
          ctx.moveTo(s - a, along);
          ctx.lineTo(s - b, along);
        }
      };
      if (band !== null) {
        ctx.fillStyle = SELECTION;
        const a = Math.max(0, Math.min(band[0], band[1]) - shift);
        const b = Math.min(length, Math.max(band[0], band[1]) - shift);
        if (b > a) {
          if (horizontal) ctx.fillRect(a, 0, b - a, s);
          else ctx.fillRect(0, a, s, b - a);
        }
      }
      ctx.strokeStyle = TICK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const tick of ticks)
        across(Math.round(tick.screen - shift) + 0.5, 0, s * TICK_LENGTH[tick.level]!);
      ctx.stroke();
      ctx.strokeStyle = RULER_GUIDE_COLOR;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const g of guides) across(Math.round(g - shift), 0, s * 0.6);
      ctx.stroke();
      ctx.fillStyle = TEXT;
      ctx.font = FONT;
      for (const tick of ticks) {
        if (tick.label === undefined) continue;
        const at = Math.round(tick.screen - shift) + 3;
        if (horizontal) {
          ctx.textBaseline = "top";
          ctx.textAlign = "left";
          ctx.fillText(tick.label, at, 2);
        } else {
          // Turned a quarter to the left, reading upwards, just below its tick.
          ctx.save();
          ctx.translate(2, at);
          ctx.rotate(-Math.PI / 2);
          ctx.textBaseline = "top";
          ctx.textAlign = "right";
          ctx.fillText(tick.label, 0, 0);
          ctx.restore();
        }
      }
      ctx.strokeStyle = EDGE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (horizontal) {
        ctx.moveTo(0, s - 0.5);
        ctx.lineTo(length, s - 0.5);
      } else {
        ctx.moveTo(s - 0.5, 0);
        ctx.lineTo(s - 0.5, length);
      }
      ctx.stroke();
    };
    if (ctxTop !== null)
      draw(
        ctxTop,
        width,
        0,
        true,
        model.top,
        model.selection?.x ?? null,
        model.guides.filter((g) => g.axis === "x").map((g) => g.screen),
      );
    if (ctxLeft !== null)
      draw(
        ctxLeft,
        Math.max(0, height - s),
        s,
        false,
        model.left,
        model.selection?.y ?? null,
        model.guides.filter((g) => g.axis === "y").map((g) => g.screen),
      );
    // The corner they share.
    if (ctxTop !== null) {
      ctxTop.fillStyle = BACKGROUND;
      ctxTop.fillRect(0, 0, s, s);
      ctxTop.strokeStyle = EDGE;
      ctxTop.beginPath();
      ctxTop.moveTo(s - 0.5, 0);
      ctxTop.lineTo(s - 0.5, s);
      ctxTop.stroke();
    }
  };

  return {
    paint,
    remove: () => {
      top.remove();
      left.remove();
    },
  };
}
