// SPDX-License-Identifier: GPL-3.0-or-later

// The table tool (docs/adr/0048-tables.md). With no table open, a drag draws
// a table's box and a click makes one of the usual size there; the new table
// is opened and its first cell edited. With a table open (the one selected
// when the tool is picked, or the one just made), the tool shows a tab over
// each column and beside each row: drag a tab to move the row or column, or
// click it to pick it, and Delete removes it; drag a line between two
// columns to share their width differently. A click in a cell edits its
// text; a drag from one cell to another, or a click with Shift, picks the
// cells between (docs/adr/0049-table-paste.md): Delete empties them, the
// arrow keys move the pick (with Shift, its far corner), Enter edits the
// first, Escape lets them go, and merging, splitting and pasting act on
// them. A click outside the table ends the tool. Each change is one command.

import type { ElementId, Point } from "@galatsa/core";
import {
  documentSettings,
  elementFacts,
  readData,
  typeSettings,
  type DrawContext,
  type EditorServices,
  type ElementPlacement,
  type ToolDefinition,
  type ToolPointerEvent,
} from "@galatsa/extension-api/editing";
import { drawingParent, pointIn } from "@galatsa/extension-select";
import { scaleAt } from "@galatsa/extension-text";
import { LINE_HEIGHT } from "@galatsa/extension-text/view";
import { rangeBetween, type CellRange } from "./cells.ts";
import {
  anchorOf,
  cellBox,
  cellKey,
  columnWidths,
  indexAt,
  tableGeometry,
  tableLabel,
  tableView,
  TABLE_TYPE,
  type TableGeometry,
  type TableModel,
} from "./view.ts";

/** A drag shorter than this many screen pixels is a click. */
const CLICK_SLOP = 3;
/** Tabs are this many CSS pixels deep; lines and tabs hit this far around. */
const TAB_PX = 14;
const HIT_PX = 5;
/** The narrowest a column is dragged to, in font sizes of its text. */
const MIN_COLUMN = 1;

/** The geometry of a table at its width, measured as it is drawn. */
export function geometryOf(
  model: TableModel,
  box: { readonly id: ElementId; readonly w: number },
  services: EditorServices | undefined,
): TableGeometry {
  return tableGeometry(model, box.w, (key, content, style, width) =>
    services
      ? services.text.layout(content, style, width, box.id, {
          part: key,
          stored: model.layouts.get(key) ?? null,
        }).height
      : model.look.fontSize * LINE_HEIGHT,
  );
}

interface Open {
  readonly id: ElementId;
  readonly model: TableModel;
  readonly placement: ElementPlacement;
  readonly geometry: TableGeometry;
}

/** What a press on an open table took hold of. */
type Hold =
  | { readonly kind: "border"; readonly index: number }
  | { readonly kind: "row" | "col"; readonly index: number };

interface Drag {
  readonly hold: Hold;
  readonly start: ToolPointerEvent;
  /** The pointer in the table's box now. */
  local: Point;
  moved: boolean;
}

/** The commands the tool runs. */
export interface TableToolCommands {
  readonly addRow: string;
  readonly removeRow: string;
  readonly removeCol: string;
  readonly moveRow: string;
  readonly moveCol: string;
  readonly setWidths: string;
  readonly clear: string;
  readonly merge: string;
  readonly split: string;
}

/** A press in a cell: a click edits it, a drag to another cell picks the cells between. */
interface CellPress {
  readonly start: ToolPointerEvent;
  /** The cell pressed (itself, not the merged cell it is in). */
  readonly part: string;
  /** The pointer reached another cell: the cells are being picked. */
  picking: boolean;
}

export function tableTool(
  insertCommand: string,
  commands: TableToolCommands,
): ToolDefinition {
  return {
    name: "table",
    label: tableLabel("tool"),
    icon: "table",
    quick: true,
    group: "insert",
    insert: true,
    cursor: "crosshair",
    commands: [
      insertCommand,
      commands.moveRow,
      commands.moveCol,
      commands.setWidths,
      commands.removeRow,
      commands.removeCol,
      commands.clear,
      commands.merge,
      commands.split,
    ],
    start(session) {
      const services = () => session.environment().services;
      /** World units per CSS pixel. */
      const px = (): number => {
        const zoom = services().camera.get().zoom;
        return Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 1;
      };
      const read = (id: ElementId): Open | null => {
        const env = session.environment();
        const placement = env.services.scene.placement(id);
        if (placement === null) return null;
        try {
          const model = tableView.read(
            readData(env, id),
            tableView.typeVersion,
            () => {},
            typeSettings(tableView, documentSettings(env)),
          );
          return {
            id,
            model,
            placement,
            geometry: geometryOf(model, { id, w: placement.w }, env.services),
          };
        } catch {
          return null;
        }
      };
      const isTable = (id: ElementId | null | undefined): id is ElementId => {
        if (id === null || id === undefined) return false;
        try {
          return elementFacts(session.environment(), id).type === TABLE_TYPE;
        } catch {
          return false;
        }
      };
      const selectedTable = (): ElementId | null => {
        const ids = services().selection.get();
        const editing = services().text.current();
        const id = ids.length === 1 ? ids[0] : editing?.id;
        return id !== undefined && read(id) !== null && isTable(id) ? id : null;
      };

      let open: ElementId | null = selectedTable();
      let picked: { kind: "row" | "col"; id: string } | null = null;
      let drag: Drag | null = null;
      let press: CellPress | null = null;
      /**
       * The cell last seen edited in the open table: a press on the canvas
       * ends the editing before the tool hears of it, and Shift+click picks
       * from that cell.
       */
      let lastEdited: string | null = null;
      const noteEdited = (): void => {
        const editing = services().text.current();
        if (editing !== null && editing.id === open && editing.part !== undefined)
          lastEdited = editing.part;
      };
      /** The cells picked in the open table, if any. */
      const pickedCells = (): { anchor: string; focus: string } | null => {
        const parts = services().parts.get();
        return parts !== null && parts.id === open ? parts : null;
      };
      const pickCells = (anchor: string, focus: string): void => {
        if (open === null) return;
        picked = null;
        services().parts.set({ id: open, anchor, focus });
        session.requestOverlay();
      };
      /** The cell itself at a point of the open table (not the merged cell it is in). */
      const rawPartAt = (o: Open, local: Point): string | null => {
        const at = indexAt(o.geometry, local.x, local.y);
        const row = at === null ? undefined : o.model.rows[at.r];
        const col = at === null ? undefined : o.model.cols[at.c];
        return row && col ? cellKey(row.id, col.id) : null;
      };
      let draw: {
        start: ToolPointerEvent;
        parent: ElementId | null;
        from: Point;
        to: Point;
      } | null = null;

      // The table's box, and points in and out of it (it may be turned).
      const toLocal = (o: Open, world: Point): Point => {
        const p = o.placement;
        const cx = p.worldX + p.w / 2;
        const cy = p.worldY + p.h / 2;
        const cos = Math.cos(-p.rot);
        const sin = Math.sin(-p.rot);
        const dx = world.x - cx;
        const dy = world.y - cy;
        return { x: dx * cos - dy * sin + p.w / 2, y: dx * sin + dy * cos + p.h / 2 };
      };
      const toWorld = (o: Open, local: Point): Point => {
        const p = o.placement;
        const cos = Math.cos(p.rot);
        const sin = Math.sin(p.rot);
        const dx = local.x - p.w / 2;
        const dy = local.y - p.h / 2;
        return {
          x: p.worldX + p.w / 2 + dx * cos - dy * sin,
          y: p.worldY + p.h / 2 + dx * sin + dy * cos,
        };
      };

      /** What a press at a point of the table's box takes hold of, if anything. */
      const holdAt = (o: Open, local: Point): Hold | null => {
        const { xs, ys, height } = o.geometry;
        const tab = TAB_PX * px();
        const hit = HIT_PX * px();
        const width = xs[xs.length - 1]!;
        if (local.y < 0 && local.y >= -tab - hit && local.x >= 0 && local.x <= width) {
          for (let c = 0; c + 1 < xs.length; c++)
            if (local.x >= xs[c]! && local.x < xs[c + 1]!)
              return { kind: "col", index: c };
        }
        if (local.x < 0 && local.x >= -tab - hit && local.y >= 0 && local.y <= height) {
          for (let r = 0; r + 1 < ys.length; r++)
            if (local.y >= ys[r]! && local.y < ys[r + 1]!)
              return { kind: "row", index: r };
        }
        if (local.y >= 0 && local.y <= height)
          for (let c = 1; c + 1 < xs.length; c++)
            if (Math.abs(local.x - xs[c]!) <= hit) return { kind: "border", index: c };
        return null;
      };

      /** Where a row or column being dragged goes: the index among the others. */
      const dropIndex = (o: Open, d: Drag): number => {
        const edges = d.hold.kind === "row" ? o.geometry.ys : o.geometry.xs;
        const v = d.hold.kind === "row" ? d.local.y : d.local.x;
        let to = 0;
        for (let i = 0; i + 1 < edges.length; i++) {
          if (i === d.hold.index) continue;
          if (v > (edges[i]! + edges[i + 1]!) / 2) to++;
        }
        return to;
      };

      /** The columns' widths after dragging the line `index` to `x`. */
      const draggedWidths = (o: Open, index: number, x: number): number[] => {
        const widths = columnWidths(o.model, o.placement.w);
        const min = Math.min(
          o.model.look.fontSize * MIN_COLUMN,
          (widths[index - 1]! + widths[index]!) / 2,
        );
        const left = o.geometry.xs[index - 1]!;
        const pair = widths[index - 1]! + widths[index]!;
        const a = Math.min(Math.max(x - left, min), pair - min);
        widths[index - 1] = a;
        widths[index] = pair - a;
        return widths;
      };

      const finishDrag = (o: Open, d: Drag): void => {
        const { hold } = d;
        if (hold.kind === "border") {
          if (!d.moved) return;
          const widths = draggedWidths(o, hold.index, d.local.x);
          const shares: Record<string, number> = {};
          o.model.cols.forEach((c, i) => (shares[c.id] = widths[i]!));
          session.run(commands.setWidths, { id: o.id, shares });
          return;
        }
        const lines = hold.kind === "row" ? o.model.rows : o.model.cols;
        const line = lines[hold.index];
        if (line === undefined) return;
        if (!d.moved) {
          picked = { kind: hold.kind, id: line.id };
          return;
        }
        const to = dropIndex(o, d);
        if (to !== hold.index)
          session.run(hold.kind === "row" ? commands.moveRow : commands.moveCol, {
            id: o.id,
            [hold.kind]: line.id,
            to,
          });
        picked = { kind: hold.kind, id: line.id };
      };

      const insertAt = (
        from: Point,
        to: Point | null,
        parent: ElementId | null,
      ): void => {
        const zoom = services().camera.get().zoom;
        const box =
          to === null
            ? { x: from.x, y: from.y }
            : {
                x: Math.min(from.x, to.x),
                y: Math.min(from.y, to.y),
                w: Math.abs(to.x - from.x),
              };
        const outcome = session.run<ElementId>(insertCommand, {
          ...box,
          scale: scaleAt(zoom),
          parent,
        });
        if (!outcome.ok) {
          session.done();
          return;
        }
        open = outcome.value;
        services().selection.set([outcome.value]);
        const o = read(outcome.value);
        const first = o?.model.rows[0];
        const col = o?.model.cols[0];
        if (first && col)
          session.editText(outcome.value, cellKey(first.id, col.id), "start");
        session.requestOverlay();
      };

      session.requestOverlay();
      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const o = open === null ? null : read(open);
          if (o === null) {
            const env = session.environment();
            const parent = drawingParent(env.doc, env.services, event);
            const from = pointIn(env.services.scene, event, parent);
            draw = { start: event, parent, from, to: from };
            return;
          }
          const local = toLocal(o, event.world);
          const hold = holdAt(o, local);
          if (hold !== null) {
            drag = { hold, start: event, local, moved: false };
            if (pickedCells() !== null) services().parts.set(null);
            session.requestOverlay();
            return;
          }
          const geometry = o.geometry;
          if (
            local.x >= 0 &&
            local.x <= o.placement.w &&
            local.y >= 0 &&
            local.y <= geometry.height
          ) {
            const part = rawPartAt(o, local);
            picked = null;
            if (part === null) return;
            // With Shift: from the first cell picked, or the cell edited, to this one.
            noteEdited();
            const from = pickedCells()?.anchor ?? lastEdited;
            if (event.modifiers.shift && from !== null) {
              pickCells(from, part);
              return;
            }
            press = { start: event, part, picking: false };
            session.requestOverlay();
            return;
          }
          // Another table: open that one. Anything else: back to the default tool.
          const hit = services().scene.elementAt(event.world, HIT_PX * px());
          if (hit !== null && isTable(hit) && read(hit) !== null) {
            open = hit;
            picked = null;
            lastEdited = null;
            services().selection.set([hit]);
            session.requestOverlay();
            return;
          }
          session.done();
        },
        pointerMove(event) {
          noteEdited();
          if (draw !== null) {
            const env = session.environment();
            draw.to = pointIn(env.services.scene, event, draw.parent);
            session.requestOverlay();
            return;
          }
          if (press !== null && open !== null) {
            const o = read(open);
            const part = o === null ? null : rawPartAt(o, toLocal(o, event.world));
            if (part !== null && (press.picking || part !== press.part)) {
              press.picking = true;
              pickCells(press.part, part);
            }
            return;
          }
          if (drag === null || open === null) {
            // The cursor tells what a press would take hold of.
            const o = open === null ? null : read(open);
            const hold = o === null ? null : holdAt(o, toLocal(o, event.world));
            session.setCursor(
              hold === null
                ? o === null
                  ? "crosshair"
                  : "default"
                : hold.kind === "border"
                  ? "ew-resize"
                  : "grab",
            );
            return;
          }
          const o = read(open);
          if (o === null) return;
          drag.local = toLocal(o, event.world);
          drag.moved ||=
            Math.hypot(
              event.screen.x - drag.start.screen.x,
              event.screen.y - drag.start.screen.y,
            ) > CLICK_SLOP;
          session.requestOverlay();
        },
        pointerUp(event) {
          if (draw !== null) {
            const d = draw;
            draw = null;
            const moved =
              Math.hypot(
                event.screen.x - d.start.screen.x,
                event.screen.y - d.start.screen.y,
              ) > CLICK_SLOP;
            insertAt(
              d.from,
              moved && Math.abs(d.to.x - d.from.x) > 0 ? d.to : null,
              d.parent,
            );
            return;
          }
          if (press !== null) {
            const p = press;
            press = null;
            if (!p.picking && open !== null) {
              // A click: edit the cell (the merged cell it is in).
              const o = read(open);
              const [row, col] = p.part.split(":");
              if (o !== null && row !== undefined && col !== undefined) {
                const a = anchorOf(o.model, row, col);
                session.editText(o.id, cellKey(a.row, a.col));
              }
            }
            session.requestOverlay();
            return;
          }
          if (drag === null || open === null) return;
          const d = drag;
          drag = null;
          const o = read(open);
          if (o !== null) finishDrag(o, d);
          session.requestOverlay();
        },
        pointerCancel() {
          draw = null;
          drag = null;
          press = null;
          session.requestOverlay();
        },
        keyDown(event) {
          if (event.key === "Escape") {
            if (drag !== null || draw !== null || press !== null) {
              drag = null;
              draw = null;
              press = null;
            } else if (picked !== null) picked = null;
            else if (pickedCells() !== null) services().parts.set(null);
            else session.done();
            session.requestOverlay();
            return true;
          }
          const cells = pickedCells();
          if (cells !== null && open !== null && picked === null) {
            const o = read(open);
            if (o === null) return false;
            if (event.key === "Delete" || event.key === "Backspace") {
              session.run(commands.clear, { id: open, ...cells });
              return true;
            }
            if (event.key === "Enter") {
              const range = rangeBetween(o.model, cells.anchor, cells.focus);
              const row = range && o.model.rows[range.r0];
              const col = range && o.model.cols[range.c0];
              if (row && col) session.editText(open, cellKey(row.id, col.id), "end");
              return true;
            }
            const step = ARROWS[event.key];
            if (step !== undefined && !event.modifiers.mod && !event.modifiers.alt) {
              const moved = stepPart(o.model, cells.focus, step);
              if (moved !== null)
                if (event.modifiers.shift) pickCells(cells.anchor, moved);
                else pickCells(moved, moved);
              return true;
            }
          }
          if (
            (event.key === "Delete" || event.key === "Backspace") &&
            picked !== null &&
            open !== null
          ) {
            const p = picked;
            picked = null;
            session.run(p.kind === "row" ? commands.removeRow : commands.removeCol, {
              id: open,
              [p.kind]: p.id,
            });
            session.requestOverlay();
            return true;
          }
          if (event.key === "Enter" && open !== null) {
            const o = read(open);
            const row = o?.model.rows[0];
            const col = o?.model.cols[0];
            if (row && col) session.editText(open, cellKey(row.id, col.id), "start");
            return true;
          }
          return false;
        },
        ownsPress(event) {
          const o = open === null ? null : read(open);
          return o !== null && holdAt(o, toLocal(o, event.world)) !== null;
        },
        drawOverlay(ctx) {
          if (draw !== null) {
            drawBox(ctx, draw.from, draw.to, px());
            return;
          }
          const o = open === null ? null : read(open);
          if (o === null) return;
          const cells = pickedCells();
          const range =
            cells === null ? null : rangeBetween(o.model, cells.anchor, cells.focus);
          drawOpen(ctx, o, picked, drag, px(), toWorld, dropIndex, draggedWidths, range);
        },
        stop() {
          draw = null;
          drag = null;
          press = null;
          picked = null;
        },
      };
    },
  };
}

const ACCENT = "#2563eb";
const TAB = "#e2e8f0";

function polygon(ctx: DrawContext, points: readonly Point[]) {
  const path = ctx.createPath();
  points.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
  path.closePath();
  return path;
}

function drawBox(ctx: DrawContext, a: Point, b: Point, px: number): void {
  const path = ctx.createPath();
  path.rect(
    Math.min(a.x, b.x),
    Math.min(a.y, b.y),
    Math.abs(b.x - a.x),
    Math.abs(b.y - a.y),
  );
  ctx.stroke(path, { color: ACCENT, width: px, dash: [4 * px, 3 * px] });
}

/** The arrow keys, as steps in rows and columns. */
const ARROWS: Readonly<Record<string, { readonly dr: number; readonly dc: number }>> = {
  ArrowUp: { dr: -1, dc: 0 },
  ArrowDown: { dr: 1, dc: 0 },
  ArrowLeft: { dr: 0, dc: -1 },
  ArrowRight: { dr: 0, dc: 1 },
};

/**
 * The cell a step away from a cell, past the edge of the merged cell it is
 * in; null at the table's edge.
 */
function stepPart(
  model: TableModel,
  part: string,
  step: { readonly dr: number; readonly dc: number },
): string | null {
  const [row, col] = part.split(":");
  let r = model.rows.findIndex((x) => x.id === row);
  let c = model.cols.findIndex((x) => x.id === col);
  if (r < 0 || c < 0) return null;
  const range = rangeBetween(model, part, part);
  if (range === null) return null;
  if (step.dr < 0) r = range.r0 - 1;
  if (step.dr > 0) r = range.r1 + 1;
  if (step.dc < 0) c = range.c0 - 1;
  if (step.dc > 0) c = range.c1 + 1;
  const nextRow = model.rows[r];
  const nextCol = model.cols[c];
  return nextRow && nextCol ? cellKey(nextRow.id, nextCol.id) : null;
}

function drawOpen(
  ctx: DrawContext,
  o: Open,
  picked: { kind: "row" | "col"; id: string } | null,
  drag: Drag | null,
  px: number,
  toWorld: (o: Open, local: Point) => Point,
  dropIndex: (o: Open, d: Drag) => number,
  draggedWidths: (o: Open, index: number, x: number) => number[],
  range: CellRange | null,
): void {
  const { xs, ys, height } = o.geometry;
  const tab = TAB_PX * px;
  const gap = tab / 4;
  const rect = (x: number, y: number, w: number, h: number) =>
    polygon(ctx, [
      toWorld(o, { x, y }),
      toWorld(o, { x: x + w, y }),
      toWorld(o, { x: x + w, y: y + h }),
      toWorld(o, { x, y: y + h }),
    ]);
  const width = xs[xs.length - 1]!;
  ctx.stroke(rect(0, 0, width, height), { color: ACCENT, width: px });
  if (range !== null) {
    // The cells picked: shaded, and outlined.
    const a = cellBox(o.model, o.geometry, range.r0, range.c0);
    const x1 = xs[range.c1 + 1]!;
    const y1 = ys[range.r1 + 1]!;
    const box = rect(a.x, a.y, x1 - a.x, y1 - a.y);
    ctx.fill(box, "#2563eb22");
    ctx.stroke(box, { color: ACCENT, width: 2 * px });
  }
  o.model.cols.forEach((c, i) => {
    const on = picked?.kind === "col" && picked.id === c.id;
    const r = rect(xs[i]! + px, -tab, xs[i + 1]! - xs[i]! - 2 * px, tab - gap);
    ctx.fill(r, on ? ACCENT : TAB);
    if (on) ctx.fill(rect(xs[i]!, 0, xs[i + 1]! - xs[i]!, height), "#2563eb22");
  });
  o.model.rows.forEach((row, i) => {
    const on = picked?.kind === "row" && picked.id === row.id;
    const r = rect(-tab, ys[i]! + px, tab - gap, ys[i + 1]! - ys[i]! - 2 * px);
    ctx.fill(r, on ? ACCENT : TAB);
    if (on) ctx.fill(rect(0, ys[i]!, width, ys[i + 1]! - ys[i]!), "#2563eb22");
  });
  if (drag === null || !drag.moved) return;
  const line = (a: Point, b: Point) => {
    const path = ctx.createPath();
    const p = toWorld(o, a);
    const q = toWorld(o, b);
    path.moveTo(p.x, p.y);
    path.lineTo(q.x, q.y);
    ctx.stroke(path, { color: ACCENT, width: 2 * px });
  };
  if (drag.hold.kind === "border") {
    const widths = draggedWidths(o, drag.hold.index, drag.local.x);
    const x = xs[drag.hold.index - 1]! + widths[drag.hold.index - 1]!;
    line({ x, y: 0 }, { x, y: height });
    return;
  }
  // Where the row or column goes: a line between the others.
  const to = dropIndex(o, drag);
  const edges = drag.hold.kind === "row" ? ys : xs;
  const others = edges
    .slice(0, -1)
    .map((_, i) => i)
    .filter((i) => i !== drag.hold.index);
  const at = to < others.length ? edges[others[to]!]! : edges[edges.length - 1]!;
  if (drag.hold.kind === "row") line({ x: 0, y: at }, { x: width, y: at });
  else line({ x: at, y: 0 }, { x: at, y: height });
}
