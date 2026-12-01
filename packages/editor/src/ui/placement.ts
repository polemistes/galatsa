// SPDX-License-Identifier: GPL-3.0-or-later

// The properties panel's fields for position, size and rotation
// (docs/adr/0026): X, Y, width and height for every selected element (a
// group's are those of its bounds, and its size changes by scaling it,
// keeping proportions), and rotation where every one may be turned (not a
// frame or a group). Each shows the first element's value, or a mixed state
// when the elements differ, and a change runs the shell's placement command,
// one undo step, which moves, resizes, scales or turns each element that does
// not have the value yet.
//
// Positions are in the space of the container the user sees an element in,
// as the selection tool moves it there: deep in a frame, numbers in root
// space would lose the precision the element needs (docs/adr/0009). They are
// shown rounded to a ten-thousandth of the element's size.
//
// A locked element's fields are shown, greyed out, as are fields the
// element's type does not allow changing (the size of an element of a
// missing extension).

import type { ElementId, Json } from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import {
  elementFacts,
  type Control,
  type ElementCapabilities,
} from "@galatsa/extension-api/editing";
import type { Editor } from "../editor.ts";
import {
  PLACEMENT_KEYS,
  SHELL,
  placementOf,
  type Placement,
  type PlacementKey,
} from "../shell-commands.ts";
import { PROPERTIES_LIMIT, type PropertySection } from "./properties.ts";

/** The section's type, as the panel keys its sections. */
export const PLACEMENT_SECTION = "editor.shell/placement";

const LABELS: { readonly [key in PlacementKey]: Label } = {
  x: "editor:placement.x",
  y: "editor:placement.y",
  w: "editor:placement.w",
  h: "editor:placement.h",
  rotation: "editor:placement.rotation",
};

const CONTROLS: { readonly [key in PlacementKey]: Control } = {
  x: { kind: "number" },
  y: { kind: "number" },
  w: { kind: "number", min: 0 },
  h: { kind: "number", min: 0 },
  rotation: { kind: "number", unit: "editor:placement.degrees" },
};

/** The section with its fields, and whether a selected element is locked. */
export interface PlacementModel {
  readonly section: PropertySection;
  readonly locked: boolean;
}

/** A value rounded to a multiple of `quantum`, without the noise of binary fractions. */
function round(value: number, quantum: number): number {
  if (!(quantum > 0) || !Number.isFinite(quantum)) return value;
  return Number((Math.round(value / quantum) * quantum).toPrecision(15));
}

/**
 * The step values are rounded to: a ten-thousandth of the smallest size
 * among the elements (a power of ten), so that rounding never moves an
 * element by a visible amount at any zoom.
 */
function quantumOf(placements: readonly Placement[]): number {
  let smallest = Infinity;
  for (const p of placements)
    for (const size of [p.w, p.h]) if (size > 0) smallest = Math.min(smallest, size);
  // Nothing with a size (lines along an axis have one side of 0, not both).
  if (smallest === Infinity) return 0;
  return 10 ** (Math.floor(Math.log10(smallest)) - 4);
}

/** The placement fields for the selection now, or null when there are none. */
export function placementModel(editor: Editor): PlacementModel | null {
  const editing = editor.services.text.current();
  const ids =
    editor.selection.length === 0 && editing !== null ? [editing.id] : editor.selection;
  if (ids.length === 0 || ids.length > PROPERTIES_LIMIT) return null;
  const r = editor.live;
  const placements: Placement[] = [];
  const shown: ElementId[] = [];
  for (const id of ids) {
    const p = placementOf(r, id);
    if (p === null) return null;
    placements.push(p);
    shown.push(id);
  }
  const ctx = { doc: editor.doc };
  const capabilities: ElementCapabilities[] = shown.map((id) => {
    try {
      return editor.host.capabilities(elementFacts(ctx, id));
    } catch {
      return { resize: false, rotate: false, editContent: false };
    }
  });
  const turning = capabilities.every((c) => c.rotate);
  const quantum = quantumOf(placements);
  const lockedEach = shown.map((id) => r.isLocked(id));
  const locked = lockedEach.some((l) => l);
  const allIds = [...shown];
  const fields = PLACEMENT_KEYS.filter((key) => key !== "rotation" || turning).map(
    (key) => {
      const values = placements.map((p) =>
        key === "rotation" ? round(p.rotation ?? 0, 0.01) : round(p[key], quantum),
      );
      const first = values[0]!;
      return {
        key,
        label: LABELS[key],
        control: CONTROLS[key],
        command: SHELL.setPlacement,
        ids: allIds,
        value: first as Json,
        mixed: values.some((v) => v !== first),
        disabled: !canChange(key, lockedEach, placements, capabilities),
      };
    },
  );
  return {
    section: {
      type: PLACEMENT_SECTION,
      label: "editor:placement.heading",
      ids: allIds,
      fields,
      actions: [],
    },
    locked,
  };
}

/**
 * Whether the field's change would be accepted for every element, as the
 * basics decide it: nothing locked (itself or by a container), and for the
 * size and the turn, what the element's type allows. Read from the
 * resolver and the types, not by asking the commands, which resolve the
 * document anew each time: with 500 elements selected that took a frame's
 * time on every change.
 */
function canChange(
  key: PlacementKey,
  locked: readonly boolean[],
  placements: readonly Placement[],
  capabilities: readonly ElementCapabilities[],
): boolean {
  if (locked.some((l) => l)) return false;
  switch (key) {
    case "x":
    case "y":
      return true;
    case "w":
    case "h":
      // A group is scaled; what in it may not be resized moves along.
      return placements.every((p, i) => p.group || capabilities[i]!.resize);
    case "rotation":
      return capabilities.every((c) => c.rotate);
  }
}
