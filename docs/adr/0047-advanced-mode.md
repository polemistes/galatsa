# 0047 Advanced mode, and room for more tools

- Status: proposed
- Date: 2026-12-03
- Code: `MODE_SETTING`, `LAST_TOOLS_SETTING` and `FOLDED_SECTIONS_SETTING` in `packages/editor/src/user-settings.ts`; the command `editor.shell/mode` in `shell-commands.ts`; the editor following the setting in `app.ts`; `toolbarModel` and `fitGroups` in `ui/toolbar.ts`, `Toolbar.svelte`, `ToolbarMenu.svelte`; `fieldGroups` and `foldKey` in `ui/properties.ts`, `Properties.svelte`; `alphaOf`, `withAlpha` and `parseHex` in `ui/color-picker.ts`, `ColorPicker.svelte`; `ToolDefinition.insert` and `FieldDefinition.section` in `packages/extension-api` (interface 1.25); the View menu on macOS in `apps/desktop/src/integration.ts`; `tests/e2e/advanced-mode.spec.ts`

## Context

Quick and advanced mode have been in the extension interface since phase 0 ([0005](0005-extension-interface.md), sections 2 and 4.5): every tool, command, field and exporter says whether it is offered in quick mode, and the editor shows only those. Advanced mode was reached only with `?mode=advanced` in the address. Phase 3 adds tables, charts, freehand, video and more, so the toolbar must hold about three times the tools it has, and an element with many fields must not become a wall in the properties panel. F3-02 makes the switch, the room, and transparency in the colour picker (a known limitation of [0021](0021-colours-and-the-canvas-background.md)).

## Decision

### The switch

The mode is the user's setting (`MODE_SETTING`, stored with the other user settings, [0017](0017-navigation-and-user-settings.md)), not the presentation's. It is switched by a command, `editor.shell/mode`, which is a button by the settings button ("Advanced", pressed while on), a choice in the settings dialog, an entry of the command search, and a check item in a View menu in the menu bar on macOS. The editor follows the stored setting when it changes, in this tab or another (`app.ts`). A `mode` in the page's address still chooses for that page, without storing; only a change of the stored value moves such a page.

The setting's key is `editor.shell.mode`: the settings service lets an extension write only keys under its own id, and the switch is the shell's command.

What is set in advanced mode stays in the document when quick mode shows the element: quick mode hides controls, it never writes. A tool not offered in the new mode is put away, also in the middle of its drag: the tool is stopped, and the rest of the drag goes nowhere (a test).

### The toolbar

- **A group of several tools is one button in advanced mode** (`ToolDefinition.group`), showing the current tool if it is one of them, else the last one used (remembered per group as a user setting), else the first, with a narrow arrow beside it opening a menu of them all, with their shortcuts. In quick mode every tool is a button, as before.
- **An Insert menu** holds what is inserted less often: the tools that ask for it (`ToolDefinition.insert`, interface 1.25: a table, a chart, video, sound) and "From a file…" (the image button's import). It is there in advanced mode, and in quick mode once a tool of that mode asks for it; otherwise quick mode keeps the image button.
- **One row.** The toolbar no longer wraps. Its parts (the groups, Insert, the history, the command groups, the file buttons, the switch and the settings) are measured, and those that do not fit before the Present button go, from the end, into a "More" menu under a button with three dots (`fitGroups`). The parts are measured and fitted before the browser draws, so nothing flickers.

At 1280 pixels in advanced mode, the program's tools and eight more (four for the Insert menu and a group of four, as the coming ones will be) stand on one row with room to spare (a test). 1280 is the smallest laptop screen we count on.

### The properties panel

In advanced mode each element type's section, and each heading in it, folds away under its heading, which is a button. Fields name their heading with `FieldDefinition.section` (interface 1.25): fields without one stand first, then each heading in the order of its first field. What is folded is a user setting (by type, and by type and heading), so it stays folded across selections and visits. Quick mode shows everything unfolded: it has few fields.

### Transparency in the colour picker

Colours were already stored as `"#rrggbb"` or `"#rrggbbaa"` ([0021](0021-colours-and-the-canvas-background.md)); the picker only dropped the alpha part. In advanced mode it has a transparency slider (0 % to 100 %), previewed while dragged and one undo step when let go, over a checkerboard. The colour code shows and takes eight digits (or four) when the colour is not opaque; an opaque colour keeps six. The palette's own colours stay opaque. The swatches show a checkerboard behind.

The SVG export ([0045](0045-export-to-svg.md)) writes a colour's alpha as `fill-opacity`, `stroke-opacity` or `stop-opacity` beside a six-digit colour, since not every program that reads SVG knows eight-digit colours.

## User behaviour (Claude's choices)

- The switch is a labelled button, "Advanced", by the settings button, rather than an icon alone: it is the way to everything else, so it should be found without a tooltip.
- In the menu bar on macOS it is in a View menu of its own; elsewhere there is no menu bar.
- The shapes' button shows the last shape used, as drawing programs do.
- What does not fit goes in a "More" menu from the end of the bar, so the tools stay in sight longest.
- A colour keeps its transparency when another colour is picked, in either mode (in quick mode the swatch's checkerboard shows it). The canvas's background has no transparency slider.
- The properties panel folds only in advanced mode.

## Known limitations

- The mode check of the desktop app (`scripts/desktop-check.ts`, "mode") reads the macOS menu item's check mark; its text in another language is not checked there.
