// SPDX-License-Identifier: GPL-3.0-or-later

// The editor shell (docs/adr/0026): the command search, the fields for
// position, size and rotation, unlocking everything, paste at a point,
// the context menu from the keyboard, and Enter with a tool. The test editor
// shows root space one to one: a screen pixel is a world unit.

import { GROUP_TYPE, type ElementId } from "@galatsa/core";
import { setLocked } from "@galatsa/core/ydoc";
import { BASICS } from "@galatsa/extension-basics";
import { INSERT_FRAME } from "@galatsa/extension-basics/testing";
import { afterEach, describe, expect, it } from "vitest";
import { isMenuKey, openKeyboardMenu, type MenuClipboard } from "./context-menu.ts";
import type { Editor } from "./editor.ts";
import { COMMAND_SEARCH, SHELL, placementOf } from "./shell-commands.ts";
import { key, testEditor } from "./test-support.ts";
import {
  filterEntries,
  fold,
  runEntry,
  searchEntries,
  type SearchEntry,
} from "./ui/command-search.ts";
import { placementModel } from "./ui/placement.ts";
import { changeField } from "./ui/properties.ts";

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

function frame(editor: Editor, x: number, y: number, w: number, h: number): ElementId {
  return must<ElementId>(editor, INSERT_FRAME, { x, y, w, h, parent: null });
}

const steps = (editor: Editor): number => editor.undo.undoStack.length;

const english = (editor: Editor) => (label: string) => editor.i18n.t(label);

describe("the command search", () => {
  it("opens with Mod+K", () => {
    const editor = make();
    const result = editor.keyDown(key("k", { ctrlKey: true }));
    expect(result).toMatchObject({ kind: "command", command: SHELL.search });
    expect(editor.services.panels.isOpen(COMMAND_SEARCH)).toBe(true);
  });

  it("offers commands that run with the selection, and tools, each with its shortcut", () => {
    const editor = make();
    const entries = searchEntries(editor);
    const byId = new Map(entries.map((e) => [e.id, e]));
    expect(byId.get(BASICS.undo)?.shortcut).toBe("Mod+z");
    expect(byId.get(BASICS.group)).toMatchObject({ kind: "command", enabled: false });
    expect(byId.get("galatsa.select/select")).toMatchObject({
      kind: "tool",
      shortcut: "v",
    });
    // Not offered: commands that need arguments of their own, and the search itself.
    expect(byId.has(BASICS.move)).toBe(false);
    expect(byId.has(SHELL.setPlacement)).toBe(false);
    expect(byId.has(SHELL.search)).toBe(false);
  });

  it("finds by part of the name, best first, folding case and accents", () => {
    const editor = make();
    const entries = searchEntries(editor);
    const names = (query: string) =>
      filterEntries(entries, query, english(editor)).map((e) => editor.i18n.t(e.label));
    expect(names("undo")[0]).toBe("Undo");
    expect(names("UNDO")[0]).toBe("Undo");
    expect(names("front")).toContain("Bring to front");
    expect(names("zzzz")).toEqual([]);
    expect(fold("Lås Opp")).toBe("las opp");
    // An empty query keeps everything.
    expect(filterEntries(entries, "  ", english(editor))).toHaveLength(entries.length);
  });

  it("finds in the user's language", () => {
    const editor = make();
    editor.i18n.setLocale("nb");
    const entries = searchEntries(editor);
    const found = filterEntries(entries, "angre", english(editor));
    expect(found[0]?.id).toBe(BASICS.undo);
  });

  it("puts what can run now before what cannot, among equally good matches", () => {
    const entries: SearchEntry[] = [
      {
        kind: "command",
        id: "a/1",
        label: "x:Group",
        description: null,
        shortcut: null,
        enabled: false,
        atCanvas: false,
      },
      {
        kind: "command",
        id: "a/2",
        label: "x:Group it",
        description: null,
        shortcut: null,
        enabled: true,
        atCanvas: false,
      },
    ];
    const text = (label: string) => label.slice(2);
    expect(filterEntries(entries, "group", text).map((e) => e.id)).toEqual([
      "a/2",
      "a/1",
    ]);
  });

  it("runs a command with the selection, as one undo step, and picks a tool", () => {
    const editor = make();
    const a = rect(editor, 10, 10, 50, 50);
    const b = rect(editor, 100, 10, 50, 50);
    editor.services.selection.set([a, b]);
    const before = steps(editor);
    const group = searchEntries(editor).find((e) => e.id === BASICS.group)!;
    expect(group.enabled).toBe(true);
    expect(runEntry(editor, group)).toBe(true);
    expect(steps(editor)).toBe(before + 1);
    expect(editor.live.get(editor.selection[0]!)?.type).toBe(GROUP_TYPE);
    const tool = searchEntries(editor).find(
      (e) => e.kind === "tool" && e.id !== editor.tools.current,
    )!;
    expect(runEntry(editor, tool)).toBe(true);
    expect(editor.tools.current).toBe(tool.id);
  });

  it("does not run what cannot run now", () => {
    const editor = make();
    const group = searchEntries(editor).find((e) => e.id === BASICS.group)!;
    const before = steps(editor);
    expect(runEntry(editor, group)).toBe(false);
    expect(steps(editor)).toBe(before);
  });
});

describe("position, size and rotation", () => {
  it("shows the selected element's place in its container's space", () => {
    const editor = make();
    const f = frame(editor, 300, 200, 400, 300);
    const inner = rect(editor, 20, 30, 40, 50, f);
    editor.services.selection.set([inner]);
    const model = placementModel(editor)!;
    const values = Object.fromEntries(model.section.fields.map((f) => [f.key, f.value]));
    // In the frame's space, not root space.
    expect(values).toEqual({ x: 20, y: 30, w: 40, h: 50, rotation: 0 });
    expect(model.locked).toBe(false);
  });

  it("changes a value as one undo step that undo takes back", () => {
    const editor = make();
    const a = rect(editor, 10, 20, 30, 40);
    editor.services.selection.set([a]);
    const field = (k: string) =>
      placementModel(editor)!.section.fields.find((f) => f.key === k)!;
    for (const [k, value] of [
      ["x", 110],
      ["y", 220],
      ["w", 300],
      ["h", 400],
      ["rotation", 90],
    ] as const) {
      const before = steps(editor);
      expect(changeField(editor, field(k), value).ok).toBe(true);
      expect(steps(editor)).toBe(before + 1);
    }
    expect(placementOf(editor.live, a)).toMatchObject({
      x: 110,
      y: 220,
      w: 300,
      h: 400,
      rotation: 90,
    });
    editor.undo.undo();
    expect(placementOf(editor.live, a)?.rotation).toBe(0);
    editor.undo.undo();
    expect(placementOf(editor.live, a)?.h).toBe(40);
  });

  it("shows mixed values for several elements, and sets each one", () => {
    const editor = make();
    const a = rect(editor, 10, 20, 30, 40);
    const b = rect(editor, 50, 20, 60, 40);
    editor.services.selection.set([a, b]);
    const model = placementModel(editor)!;
    const x = model.section.fields.find((f) => f.key === "x")!;
    const y = model.section.fields.find((f) => f.key === "y")!;
    expect(x.mixed).toBe(true);
    expect(y).toMatchObject({ mixed: false, value: 20 });
    const before = steps(editor);
    expect(changeField(editor, x, 5).ok).toBe(true);
    expect(steps(editor)).toBe(before + 1);
    expect(placementOf(editor.live, a)?.x).toBe(5);
    expect(placementOf(editor.live, b)?.x).toBe(5);
    editor.undo.undo();
    expect(placementOf(editor.live, b)?.x).toBe(50);
  });

  it("keeps a value deep in a frame exact, where root space would not", () => {
    const editor = make();
    // A frame far from the origin, with a tiny element inside.
    const f = frame(editor, 1e9, 1e9, 1e-3, 1e-3);
    const tiny = rect(editor, 1e-5, 2e-5, 3e-5, 4e-5, f);
    editor.services.selection.set([tiny]);
    const field = (k: string) =>
      placementModel(editor)!.section.fields.find((f) => f.key === k)!;
    expect(field("x").value).toBe(1e-5);
    expect(field("w").value).toBe(3e-5);
    expect(changeField(editor, field("x"), 5e-5).ok).toBe(true);
    expect(placementOf(editor.live, tiny)?.x).toBeCloseTo(5e-5, 12);
  });

  it("shows a locked element's fields greyed out, and changes nothing", () => {
    const editor = make();
    const a = rect(editor, 10, 20, 30, 40);
    setLocked(editor.doc, a, true);
    editor.services.selection.set([a]);
    const model = placementModel(editor)!;
    expect(model.locked).toBe(true);
    expect(model.section.fields.every((f) => f.disabled === true)).toBe(true);
    const before = steps(editor);
    expect(changeField(editor, model.section.fields[0]!, 99).ok).toBe(false);
    expect(steps(editor)).toBe(before);
    expect(placementOf(editor.live, a)?.x).toBe(10);
  });

  it("offers no rotation for a frame, and size by scaling for a group", () => {
    const editor = make();
    const f = frame(editor, 0, 0, 100, 100);
    editor.services.selection.set([f]);
    expect(placementModel(editor)!.section.fields.map((x) => x.key)).toEqual([
      "x",
      "y",
      "w",
      "h",
    ]);
    const a = rect(editor, 200, 200, 50, 50);
    const b = rect(editor, 300, 200, 50, 50);
    editor.services.selection.set([a, b]);
    must(editor, BASICS.group, { ids: [a, b] });
    const group = editor.selection[0]!;
    const fields = placementModel(editor)!.section.fields;
    expect(fields.map((x) => x.key)).toEqual(["x", "y", "w", "h"]);
    const w = fields.find((x) => x.key === "w")!;
    expect(w.value).toBe(150);
    expect(changeField(editor, w, 300).ok).toBe(true);
    expect(placementOf(editor.live, group)).toMatchObject({
      x: 200,
      y: 200,
      w: 300,
      h: 100,
    });
  });
});

describe("unlocking everything", () => {
  it("unlocks every locked element, in a locked frame too, as one undo step", () => {
    const editor = make();
    const f = frame(editor, 0, 0, 200, 200);
    const inner = rect(editor, 10, 10, 20, 20, f);
    const other = rect(editor, 300, 10, 20, 20);
    setLocked(editor.doc, inner, true);
    setLocked(editor.doc, f, true);
    setLocked(editor.doc, other, true);
    expect(editor.isEnabled(SHELL.unlockAll)).toBe(true);
    const before = steps(editor);
    expect(editor.runFromShortcut(SHELL.unlockAll).ok).toBe(true);
    expect(steps(editor)).toBe(before + 1);
    for (const id of [f, inner, other]) expect(editor.live.get(id)?.locked).toBe(false);
    expect(editor.isEnabled(SHELL.unlockAll)).toBe(false);
    editor.undo.undo();
    for (const id of [f, inner, other]) expect(editor.live.get(id)?.locked).toBe(true);
  });

  it("is offered by the command search only while something is locked", () => {
    const editor = make();
    const a = rect(editor, 10, 10, 20, 20);
    expect(searchEntries(editor).some((e) => e.id === SHELL.unlockAll)).toBe(false);
    setLocked(editor.doc, a, true);
    const entry = searchEntries(editor).find((e) => e.id === SHELL.unlockAll)!;
    expect(entry).toMatchObject({ enabled: true, atCanvas: true });
    expect(runEntry(editor, entry)).toBe(true);
    expect(editor.live.get(a)?.locked).toBe(false);
  });
});

describe("paste at a point", () => {
  it("puts what was copied with its corner at the point, in the frame there", () => {
    const editor = make();
    const a = rect(editor, 10, 10, 20, 20);
    const f = frame(editor, 400, 300, 200, 200);
    editor.services.selection.set([a]);
    expect(editor.clipboardCopy()).toBe(true);
    expect(editor.clipboardPaste(undefined, { x: 450, y: 350 })).toBe(true);
    const made = editor.selection[0]!;
    expect(made).not.toBe(a);
    expect(editor.live.logicalParentOf(made)).toBe(f);
    expect(editor.live.positionIn(made, null)).toEqual({ x: 450, y: 350 });
  });
});

describe("the keyboard", () => {
  const clipboard: MenuClipboard = { copy() {}, cut() {}, paste() {} };

  it("opens the context menu with Shift+F10 and the menu key", () => {
    const press = (k: string, shiftKey = false) => ({
      key: k,
      shiftKey,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    });
    expect(isMenuKey(press("F10", true))).toBe(true);
    expect(isMenuKey(press("ContextMenu"))).toBe(true);
    expect(isMenuKey(press("F10"))).toBe(false);
  });

  it("opens the selection's menu, or the menu of empty canvas, without selecting anything", () => {
    const editor = make();
    const a = rect(editor, 450, 350, 100, 100);
    openKeyboardMenu(editor, clipboard);
    // Nothing selected: the canvas's menu, though an element is in the middle.
    expect(editor.selection).toEqual([]);
    expect(editor.contextMenu.state!.entries.some((e) => e.key === "new-frame")).toBe(
      true,
    );
    editor.contextMenu.close();
    editor.services.selection.set([a]);
    openKeyboardMenu(editor, clipboard);
    const keys = editor.contextMenu.state!.entries.map((e) => e.key);
    expect(keys).toContain(BASICS.delete);
    expect(editor.contextMenu.state).toMatchObject({ x: 500, y: 400 });
  });

  it("makes with Enter what a tool makes with a click in the middle of the view", () => {
    const editor = make();
    expect(editor.tools.select("galatsa.select/frame")).toBe(true);
    const before = steps(editor);
    expect(editor.keyDown(key("Enter", { code: "Enter" }))).toEqual({ kind: "tool-key" });
    expect(steps(editor)).toBe(before + 1);
    // With the selection tool, Enter does nothing of the kind.
    editor.tools.selectDefault();
    editor.services.selection.set([]);
    const after = steps(editor);
    editor.keyDown(key("Enter", { code: "Enter" }));
    expect(steps(editor)).toBe(after);
  });
});
