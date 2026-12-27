// SPDX-License-Identifier: GPL-3.0-or-later

// The quick guide's model (docs/adr/0029): the keys come from the keyboard
// map and the player's key table, marked as on the platform; the lines on
// moving the canvas follow the navigation setting; a line whose command is
// not loaded is left out; and a line is cut into text and keys where its
// message puts them.

import { EXTENSION_API_VERSION } from "@galatsa/extension-api";
import { defineCommand, type EditExtension } from "@galatsa/extension-api/editing";
import { shapeExtension } from "@galatsa/extension-shape";
import { textExtension } from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { testEditor, testI18n } from "../test-support.ts";
import {
  memorySettingsStorage,
  NAVIGATION_SETTING,
  UserSettings,
} from "../user-settings.ts";
import { guideModel, guideParts, playerKeys, type GuideLine } from "./guide.ts";

/** Stand-ins with the routes extension's ids, which the editor does not depend on. */
const routesStandIn: EditExtension = {
  view: { id: "galatsa.routes", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    commands: [
      ["present", "F5"],
      ["present-from-here", "Shift+F5"],
      ["toggle-panel", "Shift+R"],
    ].map(([name, key]) =>
      defineCommand<undefined, void>({
        name: name!,
        label: "common:action.ok",
        shortcuts: [key!],
        quick: true,
        undoable: false,
        execute() {},
      }),
    ),
  },
};

function setup(options: { locale?: "nb" | "en"; mac?: boolean; routes?: boolean } = {}) {
  const i18n = testI18n();
  i18n.setLocale(options.locale ?? "nb");
  const loaded = loadExtensions(i18n, [
    textExtension,
    shapeExtension,
    ...(options.routes === false ? [] : [routesStandIn]),
  ]);
  expect(loaded.problems).toEqual([]);
  const settings = new UserSettings(memorySettingsStorage());
  const { editor } = testEditor({
    i18n,
    host: loaded.host,
    settings,
    platform: { mac: options.mac ?? false },
  });
  const t = (key: string, values?: { [name: string]: string }) => i18n.t(key, values);
  return { editor, settings, t };
}

/** A line of the model as it reads, keys in brackets. */
function read(
  line: GuideLine,
  t: (key: string, values?: { [n: string]: string }) => string,
) {
  return guideParts(line, t)
    .map((part) => ("key" in part ? `[${part.key}]` : part.text))
    .join("");
}

function lineOf(model: ReturnType<typeof guideModel>, message: string) {
  for (const section of model.sections)
    for (const line of section.lines)
      if (line.messageKey === `editor:${message}`) return line;
  return undefined;
}

describe("the quick guide", () => {
  it("names the keys of the keyboard map, as they are marked", () => {
    const { editor, t } = setup();
    const model = guideModel(editor, t);
    expect(model.navigation).toBe("mouse");
    // The parts on tables, charts, maps and video are left out: their extensions
    // are not loaded here.
    expect(model.sections.map((s) => s.id)).toEqual([
      "canvas",
      "paths",
      "present",
      "advanced",
      "drawing",
      "text",
      "layout",
      "import",
      "prezi",
      "share",
      "library",
      "app",
    ]);
    expect(read(lineOf(model, "guide.canvas.undo")!, t)).toBe(
      "Angre med [Ctrl+Z], og gjør om med [Ctrl+Skift+Z].",
    );
    expect(read(lineOf(model, "guide.canvas.search")!, t)).toBe(
      "Finn en kommando med [Ctrl+K]: skriv en del av navnet.",
    );
    expect(read(lineOf(model, "guide.canvas.pan.mouse")!, t)).toBe(
      "Flytt lerretet: dra på et tomt sted, eller hold [Mellomrom] og dra.",
    );
    expect(read(lineOf(model, "guide.canvas.text")!, t)).toContain("velg Tekst ([T])");
    expect(read(lineOf(model, "guide.paths.panel")!, t)).toContain("[Skift+R] viser");
    expect(read(lineOf(model, "guide.paths.order")!, t)).toContain(
      "trykk [Alt+Pil opp] eller [Alt+Pil ned]",
    );
    expect(read(lineOf(model, "guide.present.start")!, t)).toBe(
      "Start med «Presenter» øverst til høyre, eller [F5]. [Skift+F5] starter fra bildet som er valgt i stipanelet.",
    );
    expect(read(lineOf(model, "guide.present.next")!, t)).toBe(
      "Neste: [Pil høyre], [Page Down] eller [Mellomrom], eller klikk med musen. Forrige: [Pil venstre] eller [Page Up].",
    );
    expect(read(lineOf(model, "guide.present.exit")!, t)).toContain("Avslutt med [Esc].");
  });

  it("names the keys of advanced mode's tools in quick mode too", () => {
    const { editor, t } = setup({ locale: "en" });
    expect(editor.mode).toBe("quick");
    const model = guideModel(editor, t);
    // The shape pen and the point tool are advanced mode's only.
    expect(read(lineOf(model, "guide.drawing.pen")!, t)).toContain(
      "choose “Shape pen” ([D])",
    );
    expect(read(lineOf(model, "guide.drawing.points")!, t)).toContain("([E])");
    // Keys of a text being edited, which the keyboard map does not have.
    expect(read(lineOf(model, "guide.text.links")!, t)).toContain("press [Ctrl+K]");
    expect(read(lineOf(model, "guide.text.format")!, t)).toContain("[Ctrl+U] underlines");
    // Buttons and menus by the names the interface gives them.
    expect(read(lineOf(model, "guide.advanced.switch")!, t)).toContain(
      "the button “Advanced” beside the button for Settings",
    );
    expect(read(lineOf(model, "guide.text.styles")!, t)).toContain(
      "This opens “Text styles”",
    );
    // The tables' parts need the table extension.
    expect(lineOf(model, "guide.tables.insert")).toBeUndefined();
  });

  it("marks the keys as on a Mac there", () => {
    const { editor, t } = setup({ mac: true, locale: "en" });
    const model = guideModel(editor, t);
    expect(read(lineOf(model, "guide.canvas.search")!, t)).toContain("[⌘K]");
    expect(read(lineOf(model, "guide.paths.order")!, t)).toContain("[⌥↑] or [⌥↓]");
    expect(read(lineOf(model, "guide.present.back")!, t)).toMatch(
      /^\[⌫\] or \[R\] goes back/,
    );
    expect(read(lineOf(model, "guide.canvas.zoom.mouse")!, t)).toContain("Hold [⇧] and");
  });

  it("follows the navigation setting", () => {
    const { editor, settings, t } = setup({ locale: "en" });
    expect(lineOf(guideModel(editor, t), "guide.canvas.pan.trackpad")).toBeUndefined();
    settings.set(NAVIGATION_SETTING, "trackpad");
    const model = guideModel(editor, t);
    expect(model.navigation).toBe("trackpad");
    expect(lineOf(model, "guide.canvas.pan.mouse")).toBeUndefined();
    expect(read(lineOf(model, "guide.canvas.navigation.trackpad")!, t)).toBe(
      "Navigation is set to “Trackpad”. If you use a mouse, choose “Mouse” in Settings or with the button at the lower right of the canvas.",
    );
    expect(read(lineOf(model, "guide.canvas.zoom.trackpad")!, t)).toContain(
      "hold [Ctrl] and",
    );
  });

  it("leaves out a line whose command is not loaded", () => {
    const { editor, t } = setup({ routes: false });
    const model = guideModel(editor, t);
    expect(lineOf(model, "guide.present.start")).toBeUndefined();
    expect(lineOf(model, "guide.paths.panel")).toBeUndefined();
    expect(lineOf(model, "guide.paths.editPath")).toBeUndefined();
    // Lines without keys of the routes stay.
    expect(lineOf(model, "guide.paths.what")).toBeDefined();
    expect(lineOf(model, "guide.present.next")).toBeDefined();
  });

  it("takes the presentation's keys from the player's key table", () => {
    expect(playerKeys("next")).toEqual(["ArrowRight", "PageDown", " "]);
    expect(playerKeys("previous")).toEqual(["ArrowLeft", "PageUp"]);
    expect(playerKeys("back")).toEqual(["Backspace", "r"]);
    expect(playerKeys("exit")).toEqual(["Escape"]);
    expect(playerKeys("laser")).toEqual([]);
  });

  it("has a link in the place the message gives it", () => {
    const { t } = setup({ locale: "nb" });
    const link = { text: "Natural Earth", address: "https://example.test/" };
    const parts = guideParts(
      {
        messageKey: "editor:guide.mapData.data",
        keys: {},
        names: { about: "Om Galatsa", settings: "Innstillinger" },
        links: { naturalEarth: link },
      },
      t,
    );
    expect(parts).toHaveLength(3);
    expect(parts[1]).toEqual(link);
    expect(parts[2]).toMatchObject({ text: expect.stringContaining("«Om Galatsa»") });
  });

  it("cuts a line into text and keys where the message puts them", () => {
    const { t } = setup({ locale: "en" });
    const parts = guideParts(
      {
        messageKey: "editor:guide.canvas.zoomKeys",
        keys: { zoomIn: ["A"], zoomOut: ["B", "C"], viewAll: ["D"] },
        names: {},
        links: {},
      },
      t,
    );
    expect(parts).toEqual([
      { text: "With the keys: " },
      { key: "A" },
      { text: " zooms in, " },
      { key: "B" },
      { text: " or " },
      { key: "C" },
      { text: " zooms out, and " },
      { key: "D" },
      { text: " shows everything." },
    ]);
  });
});
