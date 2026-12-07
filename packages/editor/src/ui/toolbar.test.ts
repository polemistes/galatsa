// SPDX-License-Identifier: GPL-3.0-or-later

// The toolbar's model (docs/adr/0016): tools by group with the current one
// pressed, undo and redo following the history, commands with a `toolbar`
// group (a panel's toggle, pressed while the panel is open), the ways to
// present (the "present" group, one button with a menu), and shortcuts as the
// keys are marked.

import { BASICS } from "@galatsa/extension-basics";
import { EXTENSION_API_VERSION } from "@galatsa/extension-api";
import { defineCommand, type EditExtension } from "@galatsa/extension-api/editing";
import { SHAPE_INSERT, shapeExtension } from "@galatsa/extension-shape";
import { textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { pointer, testEditor, testI18n } from "../test-support.ts";
import { SHELL } from "../shell-commands.ts";
import { MODE_SETTING } from "../user-settings.ts";
import {
  fitGroups,
  PRESENT_GROUP,
  pressButton,
  shortcutText,
  toolbarModel,
  type ToolbarButton,
} from "./toolbar.ts";

const PANEL = "test.toggle/panel";

/** A command with a toolbar button that opens and closes a panel (as the routes panel's does). */
const toggleExtension: EditExtension = {
  view: { id: "test.toggle", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    commands: [
      defineCommand<undefined, void>({
        name: "toggle",
        label: "common:action.ok",
        shortcuts: ["Shift+P"],
        quick: true,
        undoable: false,
        toolbar: "panels",
        active: (ctx) => ctx.services.panels.isOpen(PANEL),
        execute(ctx) {
          if (ctx.services.panels.isOpen(PANEL)) ctx.services.panels.close(PANEL);
          else ctx.services.panels.open(PANEL);
        },
      }),
    ],
  },
};

/** Two ways to present, in the toolbar's "present" group. */
const presentExtension: EditExtension = {
  view: { id: "test.present", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    commands: ["first", "second"].map((name) =>
      defineCommand<undefined, void>({
        name,
        label: "common:action.ok",
        shortcuts: name === "first" ? ["F5"] : [],
        quick: true,
        undoable: false,
        toolbar: PRESENT_GROUP,
        execute(ctx) {
          ctx.services.presentation.start({ step: name === "first" ? 0 : 1 });
        },
      }),
    ),
  },
};

/** A tool for the Insert menu (as a table's will be), in quick mode too. */
const insertExtension: EditExtension = {
  view: { id: "test.insert", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    tools: [
      {
        name: "thing",
        label: "common:action.ok",
        quick: true,
        insert: true,
        start: () => ({}),
      },
    ],
  },
};

/** What the advanced-only tool below was told. */
const toldDrag: string[] = [];

/** A tool of advanced mode only that notes its drag (as a drawing tool would draw). */
const advancedToolExtension: EditExtension = {
  view: { id: "test.advanced", version: "0.0.0", api: EXTENSION_API_VERSION },
  contributes: {
    tools: [
      {
        name: "drag",
        label: "common:action.ok",
        start: () => ({
          pointerDown: () => void toldDrag.push("down"),
          pointerMove: () => void toldDrag.push("move"),
          pointerUp: () => void toldDrag.push("up"),
          stop: () => void toldDrag.push("stop"),
        }),
      },
    ],
  },
};

function setup(extra: EditExtension[] = []) {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [
    textExtension,
    shapeExtension,
    toggleExtension,
    presentExtension,
    ...extra,
  ]);
  expect(loaded.problems).toEqual([]);
  return testEditor({ i18n, host: loaded.host }).editor;
}

const ids = (buttons: readonly ToolbarButton[]) => buttons.map((b) => b.id);

describe("the toolbar", () => {
  it("draws the present group as the Present button and its menu, not as buttons of their own", () => {
    const editor = setup();
    const model = toolbarModel(editor);
    expect(ids(model.present)).toEqual(["test.present/first", "test.present/second"]);
    expect(model.present[0]!.shortcut).toBe("F5");
    expect(model.commands.flatMap((g) => ids(g.buttons))).not.toContain(
      "test.present/first",
    );
  });

  it("shows the tools by group, with the current one pressed, and picks them", () => {
    const editor = setup();
    const model = toolbarModel(editor);
    expect(ids(model.tools[0]!.buttons)).toEqual(["galatsa.select/select"]);
    expect(model.tools[0]!.buttons[0]!.pressed).toBe(true);
    const shapes = model.tools.find((g) => g.key === "tools:shapes")!;
    expect(ids(shapes.buttons)).toContain("galatsa.shape/rect");
    const rect = shapes.buttons.find((b) => b.id === "galatsa.shape/rect")!;
    expect(rect).toMatchObject({ pressed: false, shortcut: "r", enabled: true });
    expect(rect.icon).not.toBe("");

    pressButton(editor, rect);
    expect(editor.tools.current).toBe("galatsa.shape/rect");
    const after = toolbarModel(editor).tools.flatMap((g) => g.buttons);
    expect(after.filter((b) => b.pressed).map((b) => b.id)).toEqual([
      "galatsa.shape/rect",
    ]);
  });

  it("offers undo and redo as the history allows, and runs them", () => {
    const editor = setup();
    const history = () => toolbarModel(editor).history!.buttons;
    expect(ids(history())).toEqual([BASICS.undo, BASICS.redo]);
    expect(history().map((b) => b.enabled)).toEqual([false, false]);
    expect(history()[0]!.shortcut).toBe("Mod+z");

    const made = editor.run(SHAPE_INSERT, { kind: "rect", x: 0, y: 0, w: 10, h: 10 });
    expect(made.ok).toBe(true);
    expect(history().map((b) => b.enabled)).toEqual([true, false]);
    pressButton(editor, history()[0]!);
    expect(editor.undo.undoStack.length).toBe(0);
    expect(history().map((b) => b.enabled)).toEqual([false, true]);
    pressButton(editor, history()[1]!);
    expect(editor.undo.undoStack.length).toBe(1);
  });

  it("shows commands that ask for a button, by group, with their state", () => {
    const editor = setup();
    const toggle = () =>
      toolbarModel(editor)
        .commands.flatMap((g) => g.buttons)
        .find((b) => b.id === "test.toggle/toggle")!;
    expect(toolbarModel(editor).commands.map((g) => g.key)).toContain("commands:panels");
    expect(toggle()).toMatchObject({
      pressed: false,
      enabled: true,
      shortcut: "Shift+p",
    });
    pressButton(editor, toggle());
    expect(editor.services.panels.isOpen(PANEL)).toBe(true);
    expect(toggle().pressed).toBe(true);
    pressButton(editor, toggle());
    expect(toggle().pressed).toBe(false);
  });

  it("has one frame button, the frame tool, and no two buttons with the same icon", () => {
    const editor = setup();
    for (const mode of ["quick", "advanced"] as const) {
      editor.services.mode.set(mode);
      const model = toolbarModel(editor);
      const all = [
        ...model.tools,
        ...(model.history ? [model.history] : []),
        ...model.commands,
      ].flatMap((g) => g.buttons);
      // "Put a frame around" is in the context menu, not here.
      expect(ids(all)).not.toContain(BASICS.frame);
      const frameTool = all.find((b) => b.id === "galatsa.select/frame")!;
      expect(frameTool).toMatchObject({
        label: "galatsa.select:frame-tool",
        description: "galatsa.select:frame-tool.description",
        shortcut: "f",
      });
      const icons = all.map((b) => b.icon);
      expect(new Set(icons).size, ids(all).join(", ")).toBe(icons.length);
    }
  });
});

describe("the toolbar in advanced mode (docs/adr/0047)", () => {
  it("has the switch between the modes, pressed in advanced mode, not with the other commands", () => {
    const editor = setup();
    const model = toolbarModel(editor);
    expect(model.mode).toMatchObject({ id: SHELL.mode, pressed: false, enabled: true });
    expect(model.commands.flatMap((g) => ids(g.buttons))).not.toContain(SHELL.mode);
    pressButton(editor, model.mode!);
    expect(editor.mode).toBe("advanced");
    expect(editor.settings.get(MODE_SETTING)).toBe("advanced");
    expect(toolbarModel(editor).mode!.pressed).toBe(true);
    pressButton(editor, toolbarModel(editor).mode!);
    expect(editor.mode).toBe("quick");
    expect(editor.settings.get(MODE_SETTING)).toBe("quick");
  });

  it("shows a group of several tools as one button: the current tool, else the last used, else the first", () => {
    const editor = setup();
    const shapes = (last: { [group: string]: string } = {}) =>
      toolbarModel(editor, last).tools.find((g) => g.key === "tools:shapes")!;
    // Quick mode looks as before: every shape a button of its own.
    expect(shapes().shown).toBeNull();
    editor.services.mode.set("advanced");
    expect(shapes().buttons.length).toBeGreaterThan(1);
    expect(shapes().shown!.id).toBe(shapes().buttons[0]!.id);
    expect(shapes({ "tools:shapes": "galatsa.shape/ellipse" }).shown!.id).toBe(
      "galatsa.shape/ellipse",
    );
    // A tool that is gone is not shown.
    expect(shapes({ "tools:shapes": "galatsa.shape/gone" }).shown!.id).toBe(
      shapes().buttons[0]!.id,
    );
    editor.tools.select("galatsa.shape/arrow");
    const picked = shapes({ "tools:shapes": "galatsa.shape/ellipse" });
    expect(picked.shown).toMatchObject({ id: "galatsa.shape/arrow", pressed: true });
    // A group of one tool stays a button.
    expect(toolbarModel(editor).tools[0]!.shown).toBeNull();
  });

  it("shows a group as one button in quick mode too where a tool of it asks to be folded (docs/adr/0062)", () => {
    const editor = setup();
    const folded: EditExtension = {
      view: { id: "test.draw", version: "0.0.0", api: EXTENSION_API_VERSION },
      contributes: {
        tools: ["one", "two"].map((name) => ({
          name,
          label: "common:action.ok",
          quick: true,
          group: "drawing",
          folded: true,
          start: () => ({}),
        })),
      },
    };
    expect(editor.host.load([folded])).toEqual([]);
    const group = () =>
      toolbarModel(editor).tools.find((g) => g.key === "tools:drawing")!;
    expect(group().buttons).toHaveLength(2);
    expect(group().shown!.id).toBe("test.draw/one");
    // The shapes are still buttons of their own in quick mode.
    expect(
      toolbarModel(editor).tools.find((g) => g.key === "tools:shapes")!.shown,
    ).toBeNull();
  });

  it("has an Insert menu in advanced mode, and in quick mode once a tool of that mode asks for it", () => {
    const plain = setup();
    expect(toolbarModel(plain).insert).toBeNull();
    plain.services.mode.set("advanced");
    expect(toolbarModel(plain).insert).toEqual({ tools: [] });

    const editor = setup([insertExtension]);
    const model = toolbarModel(editor);
    expect(ids(model.insert!.tools)).toEqual(["test.insert/thing"]);
    // Not also a button of its own.
    expect(model.tools.flatMap((g) => ids(g.buttons))).not.toContain("test.insert/thing");
    pressButton(editor, model.insert!.tools[0]!);
    expect(editor.tools.current).toBe("test.insert/thing");
    expect(toolbarModel(editor).insert!.tools[0]!.pressed).toBe(true);
  });

  it("puts away a tool of advanced mode when quick mode is chosen in the middle of its drag", () => {
    const editor = setup([advancedToolExtension]);
    editor.services.mode.set("advanced");
    expect(editor.tools.select("test.advanced/drag")).toBe(true);
    toldDrag.length = 0;
    editor.pointerDown(pointer(100, 100));
    editor.pointerMove(pointer(120, 120));
    // As the switch in another window would, while the button is held.
    editor.run(SHELL.mode);
    expect(editor.mode).toBe("quick");
    expect(editor.tools.current).not.toBe("test.advanced/drag");
    editor.pointerMove(pointer(140, 140));
    editor.pointerUp(pointer(140, 140));
    expect(toldDrag).toEqual(["down", "move", "stop"]);
  });

  it("puts in the bar as many parts as fit, keeping room for the More button", () => {
    expect(fitGroups([40, 40, 40], 120, 30)).toBe(3);
    expect(fitGroups([40, 40, 40], 119, 30)).toBe(2);
    expect(fitGroups([40, 40, 40], 109, 30)).toBe(1);
    expect(fitGroups([40, 40, 40], 20, 30)).toBe(0);
    expect(fitGroups([], 0, 30)).toBe(0);
  });
});

describe("shortcuts in tooltips", () => {
  const i18n = createI18n({ locale: "nb", dev: false, storage: memoryLocaleStorage() });
  const setupNb = () => {
    loadExtensions(i18n, []);
    return (key: string) => i18n.t(key);
  };

  it("are written as the keys are marked", () => {
    const t = setupNb();
    const pc = { mac: false };
    expect(shortcutText("Mod+Shift+z", pc, t)).toBe("Ctrl+Skift+Z");
    expect(shortcutText("Shift+r", pc, t)).toBe("Skift+R");
    expect(shortcutText("Delete", pc, t)).toBe("Delete");
    expect(shortcutText("Mod++", pc, t)).toBe("Ctrl++");
    expect(shortcutText("Mod+[", pc, t)).toBe("Ctrl+[");
    const mac = { mac: true };
    expect(shortcutText("Mod+Shift+z", mac, t)).toBe("⇧⌘Z");
    expect(shortcutText("Ctrl+Alt+x", mac, t)).toBe("⌃⌥X");
    // The arrows, the delete keys and Return are symbols on a Mac, as in its menus.
    expect(shortcutText("Alt+ArrowUp", mac, t)).toBe("⌥↑");
    expect(shortcutText("Backspace", mac, t)).toBe("⌫");
    expect(shortcutText("Delete", mac, t)).toBe("⌦");
    expect(shortcutText("PageDown", pc, t)).toBe("Page Down");
    expect(shortcutText("Alt+ArrowUp", pc, t)).toBe("Alt+Pil opp");
    i18n.setLocale("en");
    expect(shortcutText("Mod+Shift+z", pc, t)).toBe("Ctrl+Shift+Z");
    expect(shortcutText(" ", pc, t)).toBe("Space");
  });
});
