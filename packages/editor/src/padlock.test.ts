// SPDX-License-Identifier: GPL-3.0-or-later

// The selection tool's padlock (docs/adr/0019): a click on a locked element
// shows it, a click on it unlocks the element as one undo step, and it goes
// away with a press elsewhere or Escape. The test editor shows root space one
// to one: a screen pixel is a world unit.

import type { ElementId, Point } from "@galatsa/core";
import { BASICS } from "@galatsa/extension-basics";
import { INSERT_FRAME } from "@galatsa/extension-basics/testing";
import { PADLOCK_RADIUS, padlockCentre } from "@galatsa/extension-select";
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "./editor.ts";
import { key, pointer, testEditor } from "./test-support.ts";

const editors: Editor[] = [];
function make(): Editor {
  const { editor } = testEditor();
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

function must<R>(editor: Editor, command: string, args?: unknown): R {
  const outcome = editor.run<R>(command, args);
  if (!outcome.ok) throw new Error(`${command}: ${outcome.reason}`);
  return outcome.value;
}

function rect(
  editor: Editor,
  x: number,
  y: number,
  w: number,
  h: number,
  parent: ElementId | null = null,
): ElementId {
  return must<ElementId>(editor, "examples.shape/insert", {
    kind: "rect",
    x,
    y,
    w,
    h,
    parent,
  });
}

function click(editor: Editor, p: Point): void {
  editor.pointerDown(pointer(p.x, p.y));
  editor.pointerUp(pointer(p.x, p.y));
}

/** Where the padlock of an element would stand on screen. */
function padlockOf(editor: Editor, id: ElementId): Point {
  const at = padlockCentre(
    editor.services.scene.bounds(id)!,
    editor.services.camera.viewport(),
    editor.camera.zoom,
  );
  // The test editor's root space is the screen.
  return { x: at.x, y: at.y };
}

function locked(editor: Editor, id: ElementId): boolean {
  return editor.live.get(id)?.locked === true;
}

describe("the padlock on a locked element", () => {
  it("unlocks the element clicked, as one undo step, and selects it", () => {
    const editor = make();
    const other = rect(editor, 500, 500, 40, 40);
    const shape = rect(editor, 100, 200, 200, 100);
    must(editor, BASICS.lock, { ids: [shape] });
    editor.services.selection.set([other]);
    click(editor, { x: 150, y: 250 });
    // The click passes over the locked element and clears the selection.
    expect(editor.selection).toEqual([]);
    const lock = padlockOf(editor, shape);
    // Beyond the upper right corner.
    expect(lock.x).toBeGreaterThan(300);
    expect(lock.y).toBeLessThan(200);
    const steps = editor.undo.undoStack.length;
    click(editor, lock);
    expect(locked(editor, shape)).toBe(false);
    expect(editor.selection).toEqual([shape]);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    editor.undo.undo();
    expect(locked(editor, shape)).toBe(true);
  });

  it("unlocks with Enter while it is shown (docs/adr/0026)", () => {
    const editor = make();
    const shape = rect(editor, 100, 200, 200, 100);
    must(editor, BASICS.lock, { ids: [shape] });
    // Without the padlock, Enter unlocks nothing.
    editor.keyDown(key("Enter", { code: "Enter" }));
    expect(locked(editor, shape)).toBe(true);
    click(editor, { x: 150, y: 250 });
    const steps = editor.undo.undoStack.length;
    editor.keyDown(key("Enter", { code: "Enter" }));
    expect(locked(editor, shape)).toBe(false);
    expect(editor.selection).toEqual([shape]);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
  });

  it("is hit within its radius only", () => {
    const editor = make();
    const shape = rect(editor, 100, 200, 200, 100);
    must(editor, BASICS.lock, { ids: [shape] });
    click(editor, { x: 150, y: 250 });
    const lock = padlockOf(editor, shape);
    // Just outside the disc: a click on empty canvas, which hides it.
    click(editor, { x: lock.x + PADLOCK_RADIUS + 2, y: lock.y });
    click(editor, lock);
    expect(locked(editor, shape)).toBe(true);
  });

  it("is not there without a click on the locked element, and goes with Escape", () => {
    const editor = make();
    const shape = rect(editor, 100, 200, 200, 100);
    must(editor, BASICS.lock, { ids: [shape] });
    const lock = padlockOf(editor, shape);
    click(editor, lock);
    expect(locked(editor, shape)).toBe(true);
    click(editor, { x: 150, y: 250 });
    expect(editor.keyDown(key("Escape"))).not.toBeNull();
    click(editor, lock);
    expect(locked(editor, shape)).toBe(true);
  });

  it("stays on screen when the corner is not", () => {
    const editor = make();
    const shape = rect(editor, -500, -500, 2000, 2000);
    must(editor, BASICS.lock, { ids: [shape] });
    click(editor, { x: 500, y: 400 });
    const lock = padlockOf(editor, shape);
    expect(lock.x).toBeLessThan(1000);
    expect(lock.y).toBeGreaterThan(0);
    click(editor, lock);
    expect(locked(editor, shape)).toBe(false);
  });

  it("for an element in a locked frame, unlocks the frame", () => {
    const editor = make();
    const frame = must<ElementId>(editor, INSERT_FRAME, {
      x: 100,
      y: 100,
      w: 400,
      h: 300,
    });
    const inner = rect(editor, 50, 50, 100, 100, frame);
    must(editor, BASICS.lock, { ids: [frame] });
    click(editor, { x: 200, y: 200 });
    click(editor, padlockOf(editor, frame));
    expect(locked(editor, frame)).toBe(false);
    expect(locked(editor, inner)).toBe(false);
    expect(editor.selection).toEqual([frame]);
  });
});
