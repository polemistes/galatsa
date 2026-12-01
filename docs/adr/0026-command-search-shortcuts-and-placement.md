# 0026 The rest of the editor shell: command search, checked shortcuts, position and size

- Status: proposed
- Date: 2026-12-01
- Code: `CommandDefinition.search` and `internal`, `ToolDefinition.commands` and `PanelDefinition.commands` in `packages/extension-api` (1.17); `shell-commands.ts` (the extension `editor.shell`: search, unlock everything, set a placement), `shortcut-check.ts`, `reach.ts`, `MENU_COMMANDS`, `isMenuKey` and `openKeyboardMenu` in `context-menu.ts`, `PasteInput.at` in `paste-target.ts`, `Editor.clipboardPaste(content, at)` and Enter with a tool in `editor.ts`, the menu keys in `dom.ts`, and `command-search.ts`, `CommandSearch.svelte`, `placement.ts`, the placement section in `Properties.svelte`, `disabled` in `FieldControl.svelte` and the icon `search` in `packages/editor/src/ui`; `PLAYER_KEYS` in `packages/player`; Enter on the padlock in `packages/extensions/select/src/tool.ts`; the `commands` of the tools and panels of `packages/extensions/{select,shape,image,routes}` and of the frame panel; "Show the whole image" as a button of the image type; `apps/web/src/extensions.ts` and `program-keys.test.ts`; `tests/e2e/command-search.spec.ts`

## Context

The first part of the editor shell ([0016](0016-toolbar-and-properties.md)) gave the program a toolbar, a properties panel and files. What was left of F1-16 (F1-16b): every command of quick mode should be reachable with the mouse and with the keyboard; a command search; default shortcuts checked for collisions, also across Norwegian and US keyboards and macOS, and against the keys the browser takes ([0005](0005-extension-interface.md) section 13, item 1; E10); and fields for position and size. Earlier reviews had found that the padlock on a locked element could not be reached with the keyboard, that locked elements could be unlocked only with a right click ([0008](0008-selection.md)), that "Paste" in the canvas's menu did not paste at the point ([0019](0019-around-the-selection.md)), and that the selection toolbar's colour could not be set to none.

## Decision

### The command search

`Mod+K` (Ctrl+K, ⌘K) or the toolbar's search button opens a box at the top of the window. Typing filters the commands of the current mode and the tools; each row shows the command's name in the user's language and the shortcut that reaches it, written as the keys are marked (`shortcutText`, 0016). The search is plain text search, no suggestions and no ranking by use (R1, no AI): every word typed must be in the name or the description, case and accents folded (é is e, å is a). Names that start with the query come first, then names with a word that starts with it, then other names, then matches in the description; within each, what can run now comes before what cannot, otherwise the registry's order. Commands that cannot run now are listed greyed out, marked "Not available now", and do nothing.

It works with the keyboard alone: the arrow keys move (and wrap), Page Up and Page Down move by eight, Enter runs, Escape closes, Tab stays in the box. A click (on release, so the box keeps the keyboard) runs a row too, and the list can be scrolled and clicked without typing. Closing gives the canvas the keyboard back.

**What it offers.** A command runs from the search the way a shortcut runs it, with the selection as its elements (`runFromShortcut`). So it offers the commands that run that way: those with shortcuts, a toolbar button, a button or entry for the selection (`selectionToolbar`, `selectionMenu`), a button among their type's `actions`, an entry in the editor's own context menu (`MENU_COMMANDS`), or `search: true` (new in 1.17). A command offered only on empty canvas (`canvas`, such as "Unlock everything") runs there at the middle of the visible area. Commands that need arguments of their own (a move by an offset, a field's value, a slide moved in the path) are not offered: their tool, panel or field reaches them.

### Every command reached with the mouse and the keyboard

`reach.ts` builds, for a mode, every place each command is reached from, and says whether the mouse and the keyboard reach that place:

| Place                                                                                                                                                                 | Mouse                      | Keyboard                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------- |
| A shortcut                                                                                                                                                            | –                          | yes                                                |
| The command search                                                                                                                                                    | yes (its button, the list) | yes                                                |
| The toolbar, the toolbar over the selection, the selection's context menu, the canvas's menu                                                                          | yes                        | yes (Tab; Shift+F10 or the menu key for the menus) |
| A field or a button of the properties panel or of a panel of fields                                                                                                   | yes                        | yes                                                |
| The editor's own controls: undo and redo, the zoom buttons, the palette in the colour picker, the background dialog, the fields for position and size, copy and paste | yes                        | yes                                                |
| A tool that runs the command (`ToolDefinition.commands`, 1.17)                                                                                                        | yes                        | where the tool has a shortcut                      |
| A custom panel whose controls run it (`PanelDefinition.commands`, 1.17)                                                                                               | yes                        | yes                                                |
| A follow-up (`follows`)                                                                                                                                               | where what it follows is   | where what it follows is                           |

A test of the whole program (`apps/web/src/program-keys.test.ts`, with the extensions the page loads, `PROGRAM_EXTENSIONS`) fails when a command of quick mode is not reached with both. A second test lists, by name, the commands whose only place for the mouse is the command search, so that a new one is noticed and either given a place of its own or added on purpose. Today: real size and showing the selection (the zoom buttons and a drag come close), moving the visible area with the arrow keys (a drag on the canvas does it with the mouse), bold, italic and the two lists while a text is edited (no bar for them yet), and folding the path panel (the panel's edge does it with the mouse, but not through the command).

`internal: true` (1.17) marks a command no part of the interface runs: a building block for other commands. The check leaves it out. Two are marked: the basics' `reparent` (a drag into a frame is a move with a target, and the context menu moves into and out of frames) and the image extension's `insert` (images come through the importer, as a fragment that is pasted).

Places that were missing, now added:

- **Tools in the keyboard's reach.** Enter on the canvas with a tool other than the default one does what a click in the middle of the visible area does: a shape, a text, a frame of the tool's size for a click. What only a drag of a tool does (pointing a slide at another element in path editing, cropping) is not reached from the keyboard; see the limitations.
- **The context menu from the keyboard.** Shift+F10 or the menu key opens the selection's menu at the middle of the selection, or, with nothing selected, the canvas's menu for the middle of the visible area. Unlike a right click, nothing under that point is selected. The browser's own `contextmenu` event that may follow the menu key is ignored.
- **Unlocking from the keyboard.** A locked element cannot be selected with a click, so the keyboard had no way to it. "Unlock everything" (`editor.shell/unlock-all`) unlocks every locked element of the presentation, outer ones first (an element in a locked frame after the frame), as one undo step; backgrounds ([0021](0021-colours-and-the-canvas-background.md)) are left as they are. It is in the canvas's menu and the command search while something is locked. And Enter, while the padlock is shown after a click on a locked element, unlocks it as a click on the padlock does.
- **"Show the whole image"** had no place in the interface: it is now a button under the image's fields.
- **Saving with the keyboard.** Ctrl+S saved the web page in the browser. Mod+S now runs "Save as file" (`editor.shell/save`), which asks the interface, through the panel service (`SAVE_REQUEST`), to save the open presentation as the toolbar's button does.
- **Paste at the point.** "Paste" in the canvas's menu puts what is pasted with its upper left corner at the point clicked, in the frame on top at its centre (`PasteInput.at`), whatever is selected. Ctrl+V keeps the rules of 0008 and 0014.
- **The colour none.** The selection toolbar's colour already offered "None" where the field allows it since the program's own colour picker came ([0021](0021-colours-and-the-canvas-background.md)); a test now shows it.
- **Fields that apply.** The properties panel and the selection toolbar already evaluated `applies` (0010); nothing changed.

### Checking the default shortcuts

`checkShortcuts` (in `shortcut-check.ts`) takes the program's default keys (`programBindings`: per mode, the commands' and the tools' shortcuts and the editor's own keys, Enter, Space, Shift+F10, the menu key and Mod+X; and the presentation's keys) and reports:

1. **The same shortcut for two targets** in one context (a mode of the canvas, or the presentation), also where only one platform makes them one: Ctrl is Mod on Windows and Linux, not on macOS.
2. **A press that stands for two targets.** Every key of a keyboard model (`LAYOUTS`: US and Norwegian, on Windows and Linux and on macOS) is pressed with every set of modifiers (Ctrl or Cmd, Shift, Alt, AltGr or Option, and the other one), as Linux reports AltGr and as Windows does (Ctrl and Alt together), and the keymap's candidates (`shortcutCandidates`, [0007](0007-editor-foundation.md)) are matched against the defaults. Where a press matches two targets, the keymap would take the first and the other would never be reached with that press. Example: `Mod+å` and `Mod+[` are one press on a Norwegian keyboard.
3. **A target no press reaches** on one of the keyboards. Example: `Mod+{` cannot be pressed on a US keyboard, where { needs Shift.
4. **The browser's keys** (`BROWSER_KEYS`). Keys Firefox and Chromium keep whatever the page does (new window, new tab, close the tab or window, reopen a tab, private window, quit, switch tabs, full screen) always fail. Keys they use but a page may take (Ctrl+Shift+B, Ctrl+Shift+Delete, Ctrl+P, F12 and the like) fail unless the program takes them on purpose, listed with a reason in `OVERRIDES`: the editing keys (Mod+Z, Y, A, C, V, X, Shift+Z), duplicate (Mod+D), group and ungroup (Mod+G, Mod+Shift+G), bold and italic (Mod+B, Mod+I), the command search (Mod+K), zooming the canvas instead of the page (Mod+0, -, =, +), the stacking order (Mod+[ and ], with Shift), and presenting (F5, Shift+F5) and saving as a file (Mod+S). The presentation's keys are checked against the browser's only, since the player reads them by code of its own ("/" would fail: Firefox's quick find).
5. **Alt with a letter or a digit** on Windows and Linux: it opens Firefox's menus, whose letters depend on the language, and on Linux Alt and a digit picks a tab (E10).

The program's keys pass (`program-keys.test.ts`). Unit tests of the check show that it finds each kind of problem (`shortcut-check.test.ts`), and the keymap's tests show the program's shortcuts pressed on Norwegian and US keyboards, Linux with AltGr and macOS with Option (`keymap.test.ts`).

**Sources.** The browsers' keys: Chrome's list of keyboard shortcuts (https://support.google.com/chrome/answer/157179), read 2026-12-01, and Firefox's key definitions (`browser/base/content/browser-sets.inc` in the source mirror https://github.com/mozilla/gecko-dev), whose `reserved="true"` marks keys a page cannot take, read the same day. The letters of Firefox's keys are in its translation files and were written from memory, as were the keys of Chromium that a page cannot take (the reserved list in Chromium's source was not read), Picture-in-Picture on Ctrl+Shift+] and the tab keys on Cmd+Shift+[ and ] on macOS. Firefox's support page with its shortcuts could not be loaded. The keyboard model (which character each key gives with Shift, AltGr and Option on US and Norwegian keyboards, on Windows, Linux and macOS) is written from memory too; the Norwegian Mac layout in particular should be checked on a Mac.

### Position, size and rotation

The properties panel shows, first and for every selection, a section "Position and size": X, Y, width and height, and rotation in degrees where every selected element may be turned (not a frame, not a group, not a type that forbids it). For several elements each field shows the first element's value, or "Mixed" when they differ, and a change gives every element that value. A group's position and size are those of its bounds, and its size changes by scaling it about its upper left corner, keeping proportions (the basics' `scale`), so changing the width of a group changes its height too.

**Deep zoom.** Positions are in the space of the container the user sees the element in (its nearest frame or group that is not gone, or the canvas), as the selection tool moves it there; never in root space, where an element deep in a frame far from the origin would lose the precision it needs ([0009](0009-camera.md)). Values are shown rounded to a ten-thousandth of the smallest size among the selected elements (a power of ten), so that rounding never moves anything visibly at any zoom: an element 3·10⁻⁵ wide in a frame at 10⁹ shows and takes 1·10⁻⁵ exactly.

**One undo step per change.** A change runs `editor.shell/set-placement` with a `FieldChange` (`{ ids, key, value }`), which runs the basics' `move`, `resize`, `scale` or `rotate` for each element that does not have the value yet, all inside one command: one undo step, refused where those are (a locked element, a type that may not be resized, an element of a missing extension), and nothing written when one of them fails.

**Locked elements and fields that cannot change.** A locked element's fields are shown greyed out (`disabled`, new on the properties panel's fields), with "Locked: unlock it to change its position or size." Fields whose command would be refused for another reason (the size of an element of a missing extension) are greyed out too.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

- Mod+S saves the presentation as a file (taken over from the browser, listed in `OVERRIDES`).
- The command search opens with **Mod+K** (Ctrl+K, ⌘K), as in many programs that run in a browser; its button is the last in the toolbar before Present. Ctrl+K is the browser's "search from the address bar", which the page takes over (listed in `OVERRIDES`).
- The search lists everything with an empty query, commands before tools; commands that cannot run now are shown greyed out rather than hidden, so that the user learns they exist.
- Enter with a tool other than the selection tool makes what a click in the middle of the visible area makes.
- Shift+F10 and the menu key open the context menu; with nothing selected, the canvas's menu for the middle of the visible area.
- "Unlock everything" unlocks every locked element at once; there is no way to pick one locked element with the keyboard.
- "Paste" in the canvas's menu puts the upper left corner at the point (as "New frame here" does), not the middle.
- Position and size come first in the properties panel, for every selection; X and Y are the upper left corner before rotation; rotation is in degrees from 0 up to 360.

## Known limitations

- What only a drag of a tool does is not reached from the keyboard: pointing a slide at another element and moving or resizing a free area in path editing (`point-stop-at`, `set-stop-area`; "Use the visible area" in the slide's panel does the latter from the keyboard), and cropping an image. Their tools count as reached from the keyboard in the check, because the tool has a shortcut and Enter clicks with it; the check cannot tell a click from a drag.
- Bold, italic and lists while a text is edited, real size, showing the selection, moving the visible area with the arrow keys and folding the path panel reach the mouse only through the command search (listed in the test).
- The check of the browser's keys and the keyboard model are written partly from memory (see Sources). Other layouts (German, French, Nordic other than Norwegian) are not modelled; letters are matched by character, as before.
- Copy and paste from the command search use the editor's own memory, not the system clipboard, which a page can only read in a paste event.
- A tool with a click that does nothing in the middle of the view (cropping, with no image there) does nothing on Enter either.
- The command search reads what it offers when it opens; a change of the selection while it is open (by another user) is not shown.
- User-defined shortcuts do not exist yet; when they come, the same check should run on them.

## Tests

- `packages/editor/src/shell.test.ts`: the search opens with Mod+K; offers commands that run with the selection and tools with their shortcuts, and not commands that need arguments; finds by part of the name, case and accents folded, best first, in English and Norwegian; puts what can run before what cannot; runs a command as one undo step and picks a tool; runs nothing that cannot run. Position, size and rotation: values in a frame's space; each change one undo step that undo takes back; mixed values and one value for all; exact deep in a frame far from the origin; a locked element greyed out and unchanged; no rotation for a frame, and size by scaling for a group. Unlock everything: a locked frame and what is in it, one undo step, and offered by the search only while something is locked. Paste at a point, into the frame there. Shift+F10 and the menu key; the keyboard menu for the selection and for empty canvas, selecting nothing; Enter with a tool.
- `packages/editor/src/shortcut-check.test.ts`: the check passes good keys and finds a duplicate (also one only on Windows and Linux), a press that is two targets (on a US keyboard, and on a Norwegian one only), a key no press reaches on a US keyboard, the browser's kept and used keys and passes the overrides, Alt with a letter or a digit, the presentation's keys against the browser's only; the keyboard model presses AltGr, Option and dead keys; and the editor's keys with the extensions of its tests pass.
- `packages/editor/src/keymap.test.ts`: the program's shortcuts pressed on Norwegian and US keyboards, on Linux with AltGr and on macOS: the search, the lists, Shift and a digit, the stacking order by place and by character, zoom, Shift+R and F2.
- `packages/editor/src/padlock.test.ts`: Enter unlocks while the padlock is shown, and not otherwise.
- `apps/web/src/program-keys.test.ts`: with the program's extensions, every command of quick mode is reached with the mouse and the keyboard; the commands whose only mouse place is the search are exactly the listed ones; the default keys pass the check.
- `tests/e2e/command-search.spec.ts` (Chromium): a command found and run with the keyboard alone, as one undo step, the shortcut shown, and the canvas taking the keyboard back (Ctrl+Z after it); the arrow keys, "nothing found" and Escape; the search in Norwegian, from its toolbar button with its tooltip, picking a tool, and Enter with the tool; position, size and rotation changed in the panel, one undo step each, taken back one by one; a frame's own space, mixed values, one value for two elements, a locked element greyed out; Shift+F10 opens the menu with the keyboard on its first entry, and "Unlock everything" from the search; Ctrl+S asks for the file to save to; the selection toolbar's colour set to none; "Paste" in the canvas's menu at the point.

## Alternatives considered

- **Every command in the search, with its arguments asked for.** A move or a field's value would need a form per command; their own places (the fields, the tools) are better at that.
- **The search counted only as a keyboard place.** The test would then fail for commands that have keys only; giving each of them a button of its own now would crowd the toolbar. Counting the search for the mouse, and listing by name the commands that rely on it, keeps the gap visible without hiding it.
- **A flag on each command saying where it is reached.** The tools and panels know which commands they run, so they say it (`commands`), as fields already do through their `command`.
- **Positions in root space.** Simpler, but wrong deep in a frame (0009).
- **Width and height as a scale factor for a group.** A number the user does not see anywhere else; the bounds' width and height are what the selection box shows.
- **Another key for the search (F1, Ctrl+Shift+P, Ctrl+/).** F1 is the browsers' help, Ctrl+Shift+P is Firefox's private window and kept by the browser, and Ctrl+/ is hard to press on a Norwegian keyboard (Ctrl+Shift+7).
