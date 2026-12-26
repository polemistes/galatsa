// SPDX-License-Identifier: GPL-3.0-or-later

// Where panels stand (docs/adr/0018): the start column's panels, open or
// folded away, kept in the user's settings; the end column's, shown under
// the properties whenever visible, or while open for a panel without a side.

import { FRAME_TYPE } from "@galatsa/core";
import { addElement } from "@galatsa/core/ydoc";
import { EXTENSION_API_VERSION } from "@galatsa/extension-api";
import type { EditExtension, PanelDefinition } from "@galatsa/extension-api/editing";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { testEditor, testI18n } from "../test-support.ts";
import {
  applyFolded,
  columnPanels,
  foldedAfter,
  overSide,
  startPanelIds,
} from "./panels.ts";

let shown = true;

const panel = (name: string, more: Partial<PanelDefinition> = {}): PanelDefinition => ({
  name,
  label: "common:action.ok",
  quick: true,
  location: "side",
  content: { kind: "fields", fields: [] },
  ...more,
});

const panelsExtension: EditExtension = {
  view: { id: "test.panels", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    panels: [
      panel("start", { side: "start" }),
      panel("always", { side: "end", visible: () => shown }),
      panel("opened"),
      panel("tool", {
        location: "floating",
        visible: (ctx) => ctx.services.selection.get().length > 0,
      }),
    ],
  },
};

function setup() {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [panelsExtension]);
  expect(loaded.problems).toEqual([]);
  return testEditor({ i18n, host: loaded.host }).editor;
}

const ids = (list: readonly { id: string }[]) => list.map((p) => p.id);

describe("the panels' columns", () => {
  it("shows a start panel while it is open, and lists it as folded otherwise", () => {
    const editor = setup();
    expect(startPanelIds(editor)).toEqual(["test.panels/start"]);
    expect(columnPanels(editor, "start")).toEqual({
      shown: [],
      folded: [expect.objectContaining({ id: "test.panels/start" })],
    });
    editor.services.panels.open("test.panels/start");
    expect(ids(columnPanels(editor, "start").shown)).toEqual(["test.panels/start"]);
    expect(columnPanels(editor, "start").folded).toEqual([]);
  });

  it("shows an end panel whenever it is visible, and one without a side while open", () => {
    const editor = setup();
    shown = true;
    expect(ids(columnPanels(editor, "end").shown)).toEqual(["test.panels/always"]);
    editor.services.panels.open("test.panels/opened");
    expect(ids(columnPanels(editor, "end").shown)).toEqual([
      "test.panels/always",
      "test.panels/opened",
    ]);
    shown = false;
    expect(ids(columnPanels(editor, "end").shown)).toEqual(["test.panels/opened"]);
    shown = true;
  });

  it("shows a floating panel over the canvas while it is visible, clear of what is selected", () => {
    const editor = setup();
    expect(columnPanels(editor, "over")).toEqual({ shown: [], folded: [] });
    // The canvas is 800 high, and shows as much of the world.
    const select = (y: number, h: number): void => {
      const id = addElement(editor.doc, { type: FRAME_TYPE, x: 0, y, size: { w: 9, h } });
      editor.services.selection.set([id]);
    };
    select(300, 200);
    expect(ids(columnPanels(editor, "over").shown)).toEqual(["test.panels/tool"]);
    expect(columnPanels(editor, "end").shown).not.toContainEqual(
      expect.objectContaining({ id: "test.panels/tool" }),
    );
    expect(overSide(editor, 150)).toBe("top");
    select(50, 300);
    expect(overSide(editor, 150)).toBe("bottom");
    // All of the canvas: where it hides the least, at the top when it is alike.
    select(-100, 1000);
    expect(overSide(editor, 150)).toBe("top");
  });

  it("opens the start panels the user did not fold, and remembers what is folded", () => {
    const editor = setup();
    applyFolded(editor, []);
    expect(editor.services.panels.isOpen("test.panels/start")).toBe(true);
    // Another set of extensions' folded panel is kept as it was.
    expect(foldedAfter(editor, ["other/panel"])).toEqual(["other/panel"]);
    editor.services.panels.close("test.panels/start");
    expect(foldedAfter(editor, ["other/panel"])).toEqual([
      "other/panel",
      "test.panels/start",
    ]);
    applyFolded(editor, ["test.panels/start"]);
    expect(editor.services.panels.isOpen("test.panels/start")).toBe(false);
  });
});
