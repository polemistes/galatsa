# 0029 The quick guide

- Status: proposed
- Date: 2026-12-01
- Code: `ui/guide.ts`, `ui/GuideDialog.svelte`, the offer in `ui/EditorUi.svelte`, the icon `help` and the Mac key symbols of `shortcutText` in `ui/toolbar.ts`, the command `editor.shell/guide` in `shell-commands.ts`, `GUIDE_OFFER_SETTING` in `user-settings.ts`, and the override of F1 in `shortcut-check.ts`, all in `packages/editor`; the `guide.*` and new `key.*` messages of the editor; `packages/editor/src/ui/guide.test.ts`, `tests/e2e/guide.spec.ts`

## Context

F1-19 asks for a short guide in Norwegian and English to the canvas, paths and presenting, in the words of the interface (E15), available in the program without a network. It is read in a few minutes. Two things make a guide written once go wrong later: the keys it names, which change when a command's shortcut changes, and what moves the canvas, which depends on the user's setting "Navigation" (Mouse or Trackpad, E25). macOS marks the keys differently.

## Decision

**What it is.** A modal dialog, as the settings are ([0017](0017-navigation-and-user-settings.md)): a short introduction and three parts, "The canvas", "Paths" and "Presenting", each a list of short lines. It is opened by a command of the editor shell, "Quick guide" (`editor.shell/guide`): with F1, with a button next to the command search in the toolbar, and from the command search. Escape or "Close" closes it, and the canvas (or the text being edited) has the keyboard again. All text is in the editor's message files (`guide.*`).

**The keys are read, not written.** A line's message has placeholders for keys (`{undo}`), and `guideModel` fills them in where the program reads its keys:

- commands and tools: the keyboard map of the current mode, the first shortcut each kept, as the toolbar's tooltips show them ([0016](0016-toolbar-and-properties.md));
- presenting: the player's key table (`keyAction`); for each action the guide lists the keys it names (next: the right arrow, Page Down, Space), and shows each only if the player gives it that action;
- the few keys that are no command: Space held (the editor's own key, `EDITOR_KEYS`), Shift or Ctrl (⌘) with the mouse, and the path panel's Alt with an arrow. These are named in `guide.ts`, next to why.

Every key goes through `shortcutText`, so it is marked as on the platform: "Ctrl+Shift+Z" on Windows and Linux, "⇧⌘Z" on macOS. On macOS the arrows, the two delete keys and Return are now symbols too ("⌥↑", "⌫"), as in the system's menus; this also changes the toolbar's tooltips and the command search there. A line whose command or tool is not there (its extension is not loaded) is left out rather than naming a key that does nothing. The dialog draws each key as a `<kbd>` in the place the message puts it (`guideParts`: the message is formatted with markers from the private use area, then cut at them), so a translation can put the keys where its sentence needs them.

**It follows the navigation setting.** The first lines of "The canvas" say which setting is chosen, how to change it, and how to move and zoom with it: with Mouse, drag an empty place or hold Space, the wheel zooms, Shift and the wheel move sideways; with Trackpad, two fingers move, a pinch or Ctrl (⌘) and two fingers zoom. A change of the setting while the guide is open changes the lines.

**Offered on an empty canvas.** While the presentation is empty, a small card at the top of the canvas, in the middle, says "New to Galatsa? Read a quick guide …", with "Read the guide" and "Don't show again". Once the guide has been opened in any way, or the offer is turned down, it is not made again (`GUIDE_OFFER_SETTING`, in the user's settings). It goes away while the canvas has content and comes back on an empty one until then. The top of the canvas was chosen because the document's bar is at the lower left and the zoom controls at the lower right.

**F1** is the browsers' help key on Windows and Linux; the program takes it over on purpose (`OVERRIDES` in `shortcut-check.ts`), as help in most programs. On a Mac keyboard F1 is often a brightness key; the button and the command search reach the guide there.

## Consequences

- A guide that cannot drift from the keys, and a guide that is right for the user's input device.
- The guide's text names a few buttons and menu entries by their text («Sett inn bildefil», «Lag ramme rundt»). Those are in the same message files, but a change of one of them must be followed in the guide by hand. The names of the Present button, the settings and the navigation choices are filled in from their own messages.
- The guide is not a full manual. What it leaves out (styles, colours, shown one at a time, the notes in detail) is found in the program itself, through the command search and the tooltips.
- `packages/extension-api` is unchanged.

## Tests

- `packages/editor/src/ui/guide.test.ts` (Node): the keys of the keyboard map in Norwegian; on a Mac ("⌘K", "⌥↑", "⌫"); the lines for Mouse and for Trackpad; a line left out when the routes are not loaded; the player's keys from its key table; a line cut into text and keys.
- `packages/editor/src/ui/toolbar.test.ts`: the Mac symbols, Page Down, and Alt with an arrow on Windows and Linux.
- `tests/e2e/guide.spec.ts` (Chromium): in English, the offer on an empty canvas opening the guide, the three parts, the keys, Escape giving the canvas the keyboard, the offer not made again after a reload, F1 and "Close"; in Norwegian, "Don't show again", the toolbar button with F1 in its tooltip, the keys, Trackpad chosen at the canvas's corner and the guide found with the command search saying what Trackpad does.
