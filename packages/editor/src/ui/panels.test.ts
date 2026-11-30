// SPDX-License-Identifier: GPL-3.0-or-later

// Where panels stand (docs/adr/0018): the start column's panels, open or
// folded away, kept in the user's settings; the end column's, shown under
// the properties whenever visible, or while open for a panel without a side.

import { EXTENSION_API_VERSION } from "@galatsa/extension-api";
import type { EditExtension, PanelDefinition } from "@galatsa/extension-api/editing";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { testEditor, testI18n } from "../test-support.ts";
import { applyFolded, columnPanels, foldedAfter, startPanelIds } from "./panels.ts";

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
