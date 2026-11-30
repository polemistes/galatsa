// SPDX-License-Identifier: GPL-3.0-or-later

// The route on the canvas, while the routes panel is open: the outline of
// what each stop shows, a line through their centres in playing order, and a
// numbered mark at each centre. The chosen stop is drawn stronger. Sizes are
// in screen pixels whatever the zoom. Drawn in root space, like a tool's
// preview (docs/adr/0013-routes-and-stops.md).

import { Resolver, regionToWorld, stopRegion, type Rect } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type { CommandContext, OverlayDefinition } from "@galatsa/extension-api/editing";
import { ROUTES_PANEL } from "./commands.ts";
import { readRoutes, routeSteps } from "./model.ts";
import { currentChoice, storedChoice } from "./state.ts";
import type * as Y from "yjs";

const LINE = "#7c3aed";
const CHOSEN = "#db2777";
/** Radius of the numbered mark, in CSS pixels. */
const MARK = 10;

type Shapes = { readonly rects: readonly (Rect | null)[]; readonly chosen: number };

/**
 * The shapes last worked out for each document, with the number of the
 * document's updates then and the choice: the line is drawn in every frame
 * (a pan, a drag), and is the same until the document or the choice changes.
 */
const cache = new WeakMap<
  Y.Doc,
  { updates: number; key: string | null; shapes: Shapes | null }
>();

function cacheOf(doc: Y.Doc) {
  let found = cache.get(doc);
  if (found === undefined) {
    const made = {
      updates: 0,
      key: null as string | null,
      shapes: null as Shapes | null,
    };
    doc.on("update", () => {
      made.updates++;
    });
    cache.set(doc, made);
    found = made;
  }
  return found;
}

/** The regions of the steps of the route shown, in root space, and which step is chosen. */
export function routeShapes(context: CommandContext): Shapes {
  const doc = context.doc;
  const slot = cacheOf(doc);
  // What is shown follows from the document and the stored choice alone.
  const stored = storedChoice(doc);
  const key = `${slot.updates} ${stored.route ?? ""} ${stored.entry ?? ""}`;
  if (slot.key === key && slot.shapes !== null) return slot.shapes;
  const sr = readRoutes(doc);
  slot.shapes = shapesOf(context, sr, currentChoice(doc, sr));
  slot.key = key;
  return slot.shapes;
}

function shapesOf(
  context: CommandContext,
  sr: ReturnType<typeof readRoutes>,
  choice: ReturnType<typeof currentChoice>,
): Shapes {
  if (choice.route === null) return { rects: [], chosen: -1 };
  const steps = routeSteps(sr, choice.route);
  const r = new Resolver(yLookup(context.doc));
  const rects = steps.map((step) => {
    const region = stopRegion(sr, r, step.stop);
    return region === null ? null : regionToWorld(r, region);
  });
  return { rects, chosen: steps.findIndex((step) => step.entry === choice.entry) };
}

export const routeOverlay: OverlayDefinition = {
  name: "route",
  quick: true,
  visible: (context) => context.services.panels.isOpen(ROUTES_PANEL),
  draw(ctx, context) {
    const { rects, chosen } = routeShapes(context);
    if (rects.length === 0) return;
    // One CSS pixel in root units: the camera's zoom is CSS pixels per unit.
    const px = 1 / context.services.camera.get().zoom;
    rects.forEach((rect, i) => {
      if (rect === null) return;
      const outline = ctx.createPath();
      outline.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.stroke(
        outline,
        i === chosen
          ? { color: CHOSEN, width: 2 * px }
          : { color: LINE, width: px, dash: [6 * px, 4 * px] },
      );
    });
    const centres = rects.map((rect) =>
      rect === null ? null : { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
    );
    const line = ctx.createPath();
    let started = false;
    for (const c of centres) {
      if (c === null) continue;
      if (started) line.lineTo(c.x, c.y);
      else line.moveTo(c.x, c.y);
      started = true;
    }
    ctx.stroke(line, { color: LINE, width: 2 * px, join: "round", cap: "round" });
    centres.forEach((c, i) => {
      if (c === null) return;
      const mark = ctx.createPath();
      mark.arc(c.x, c.y, MARK * px, 0, Math.PI * 2);
      ctx.fill(mark, i === chosen ? CHOSEN : LINE);
      const text = ctx.layoutText(
        String(i + 1),
        {
          fontFamily: "system-ui, sans-serif",
          fontSize: 11 * px,
          color: "#ffffff",
          align: "center",
          bold: true,
        },
        2 * MARK * px,
      );
      ctx.drawText(text, c.x - MARK * px, c.y - text.height / 2);
    });
  },
};
