// SPDX-License-Identifier: GPL-3.0-or-later

// The whole program's commands and keys (docs/adr/0026), with the
// extensions the page loads:
//
// - every command of quick and of advanced mode is reached with the mouse and with the
//   keyboard (the editor's `unreached`, which goes through the registry);
// - the default shortcuts do not collide, on US and Norwegian keyboards, on
//   Windows, Linux and macOS, and none is a key the browser takes
//   (`checkShortcuts`); the presentation's keys included.

import {
  checkShortcuts,
  loadExtensions,
  problemText,
  reachability,
  programBindings,
  TOOL_KEYS,
  toolKeyFor,
  unreached,
} from "@galatsa/editor";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import { PROGRAM_EXTENSIONS } from "./extensions.ts";

function program() {
  const i18n = createI18n({ locale: "en", dev: false, storage: memoryLocaleStorage() });
  const loaded = loadExtensions(i18n, PROGRAM_EXTENSIONS);
  expect(loaded.problems).toEqual([]);
  return loaded.host;
}

describe("the program's commands", () => {
  it.each(["quick", "advanced"] as const)(
    "are each reached with the mouse and with the keyboard in %s mode",
    (mode) => {
      const missing = unreached(program(), mode).map(
        (p) =>
          `${p.command}: ${[!p.mouse ? "no mouse" : "", !p.keyboard ? "no keyboard" : ""]
            .filter((s) => s !== "")
            .join(", ")} (${p.places.map((r) => r.place).join("; ") || "nowhere"})`,
      );
      expect(missing).toEqual([]);
    },
  );

  it("reach the mouse only through the command search where that is known and chosen", () => {
    // Commands of keys that work on the canvas or in a text being edited,
    // whose mouse counterpart is a gesture (dragging the canvas) or the
    // search's list. A new one shows up here, to be given a place of its
    // own or added to this list on purpose (docs/adr/0026).
    const host = program();
    const onlySearch = [...reachability(host, "quick")]
      .filter(
        ([id, places]) =>
          host.commands.get(id)?.definition.internal !== true &&
          places.every((p) => !p.mouse || p.place === "command search"),
      )
      .map(([id]) => id);
    expect(onlySearch).toEqual([
      // Real size and the selection in view: the zoom buttons and a drag
      // come close; the search has them.
      "editor.navigation/actual-size",
      "editor.navigation/view-selection",
      // Moving the visible area: with the mouse, a drag on the canvas.
      "editor.navigation/pan-left",
      "editor.navigation/pan-right",
      "editor.navigation/pan-up",
      "editor.navigation/pan-down",
      // Bold, italic and lists while a text is edited: no bar for them yet.
      "galatsa.text/bold",
      "galatsa.text/italic",
      "galatsa.text/underline",
      "galatsa.text/bullets",
      "galatsa.text/numbers",
      // Folding the path panel: with the mouse, the edge of the panel.
      "galatsa.routes/toggle-panel",
    ]);
  });
});

describe("the program's default keys", () => {
  it("name the tools' own keys of tools the program has", () => {
    const tools = program()
      .tools("advanced")
      .map((t) => t.id);
    const stale = TOOL_KEYS.filter((entry) => !tools.some((id) => toolKeyFor(entry, id)));
    expect(stale).toEqual([]);
  });

  it("do not collide, and are not the browser's", () => {
    const problems = checkShortcuts(programBindings(program()));
    expect(problems.map(problemText)).toEqual([]);
  });
});
