# 00NN Navigation and the user's settings

- Status: proposed
- Date: 2026-11-30
- Code: `wheelAction` and `Navigation` in `packages/player/src/wheel.ts`; the wheel in `packages/editor/src/dom.ts` and `packages/player/src/player.ts`; the drag rules of the selection tool (`packages/extensions/select/src/tool.ts`); `UserSettings` and the settings in `packages/editor/src/user-settings.ts`; `EditorApp.settings`; `SettingsDialog.svelte` and `ZoomControls.svelte` in `packages/editor/src/ui`; `MotionService` and `MotionPreference` in `packages/extension-api` (`EditorServices.motion`), read by the jump to a slide in `packages/extensions/routes/src/jump.ts`; `tests/e2e/navigation.spec.ts`, `tests/e2e/camera.spec.ts`, `tests/e2e/webkitgtk/camera_check.py`

## Context

The camera ([0009](0009-camera.md)) followed the conventions of documents: the wheel scrolled the canvas, Ctrl or Cmd with the wheel zoomed, and a drag on empty canvas drew a band that selected. Users of the third test release found this the wrong way round for a program whose canvas is the presentation: they zoom far more than they select, and expect the wheel to zoom and a drag to move the canvas, as in map programs and other canvas presentation programs.

A wheel event does not say whether it comes from a mouse wheel or from two fingers on a trackpad. Programs that guess (from the size and the rhythm of the deltas) guess wrong now and then, and a guess that changes what the wheel does in the middle of a movement is worse than either fixed rule. The users decided that the program does not guess: the user picks a setting, and the mouse is the default.

The program had nowhere for settings that belong to the user rather than to the presentation: the language was a menu in the toolbar, and the user's preference for motion (follow the system's "reduce motion", always without motion, allow motion) existed in the code without a place in the interface.

## Decision

### The wheel follows the setting "Navigation"

`wheelAction(event, navigation, width, height)` in the player package decides what a wheel event does, the same in the editor and in a presentation:

- **Mouse** (the default): the wheel zooms about the pointer, with Ctrl or Cmd and without, by the step Ctrl and the wheel had (`e^(0.01 × dy)`, dy capped at 25 pixels per event, about 1.28 per notch in every browser). Shift and the wheel move the view sideways, and so does a wheel that moves only sideways (a tilted wheel). With a trackpad in this setting, two fingers up and down zoom, a pinch zooms and a drag moves the view: it works, but the usual movement for moving the view is missing.
- **Trackpad**: two fingers (the wheel without Ctrl) move the view, Shift turns a vertical wheel sideways, and Ctrl or Cmd with the wheel zooms. Browsers send a trackpad pinch as the wheel with Ctrl, so a pinch zooms. With a mouse this is the old rule: the wheel scrolls, Ctrl and the wheel zoom.

Safari's gesture events and two touch pointers zoom in both settings, as before.

### A drag on empty canvas moves the canvas

The selection tool decides what a press does, since only it knows its handles, the frames' names and the selection's box:

- A press on empty canvas (a locked element counts as empty) that is dragged moves the canvas; one that moves less than 3 pixels (8 for a finger or a pen) is a click and clears the selection, as before. The canvas is moved through the camera service, by the pointer's movement on screen, so the point pressed stays under the pointer. The selection is kept.
- A press on the background of a frame that is not selected does the same: a drag moves the canvas, a click selects the frame. A selected frame is moved by a drag on its background, and any frame by its name above it. Between the elements of a selection, the selection is moved, as before.
- **Shift and a drag** on empty canvas draw the band. It adds what it touches to the selection, as Shift does elsewhere in the tool; on a frame's background it selects among what is in the frame.
- **A finger or a pen held still** for half a second (`HOLD_MS`, within 8 pixels) on empty canvas, or on the background of a frame that is not selected, turns the press into a band: a ring around the finger shows it is ready, and a drag then draws the band, which replaces the selection. Let go without a drag, it is a click. A finger that moves at once moves the canvas, and a second finger still takes the first one's press back and pinches ([0009](0009-camera.md)).

The middle button and Space with a drag move the canvas over elements too, as before. There are no scroll bars: a drag moves the canvas in both settings.

### The user's settings

`UserSettings` holds settings that belong to the person using the program, kept in the browser's localStorage as one JSON object under `galatsa.settings` (for the session only where localStorage cannot be used). Each setting is declared once with its key, its default and what it accepts (`choiceSetting`, `booleanSetting`, `numberSetting`); a stored value it does not accept reads as the default. Later settings (the panels' widths, whether new frames become slides) are declared the same way. The language stays with the translations, which already remember it (`browserLocaleStorage`).

The first two are `NAVIGATION_SETTING` (`"mouse"` or `"trackpad"`) and `MOTION_SETTING` (`"system"`, `"reduce"`, `"allow"`). The editor reads the navigation setting at every wheel event and passes it to the player when a presentation starts, with the motion preference as the player's `preferences.motion`.

### The settings in the interface

- A gear at the end of the toolbar opens **Settings**, a modal `<dialog>` (the keyboard stays in it, Escape closes it, focus goes back to the gear): **Language** (moved here from the toolbar), **Navigation** (Mouse or Trackpad, each with a line on what it does) and **Motion** (Follow the system, Always without motion, Allow motion). Choices are radio buttons, so the arrow keys choose.
- At the canvas's lower right corner: a switch between Mouse and Trackpad (two buttons, the current one pressed), zoom out, zoom in and show everything (the navigation commands, with their shortcuts in the tooltips). "Show everything" is greyed out while the canvas is empty.

### The motion preference in the extension interface

A jump to a slide while editing is the routes extension's, and the extension has no access to the program's settings. `EditorServices` gets `motion: MotionService`, whose `preference()` gives the user's `MotionPreference`; the jump resolves its comfort settings with it and the system's setting, as a presentation does. The addition is additive. `MotionPreference` is the same union as the transitions extension's type of that name.

## Consequences

- The wheel no longer scrolls by default; trackpad users must pick the setting once. The setting is two clicks away, at the canvas's corner.
- Drawing a band takes Shift (or holding a finger still); a band no longer starts from a plain drag. Tests that drew bands with a plain drag now hold Shift.
- Moving a frame that is not selected takes its name, or a click first.
- The setting is per browser, not per user account: there are none.

## Open

- Zoom per notch, the 3 and 8 pixel thresholds and the half second are our choices, not measured with users. The users try both settings with a mouse and a trackpad on Linux and macOS, and the partner on Windows.

## Tests

- `packages/player/src/wheel.test.ts`: what the wheel does in each setting, with Ctrl, Cmd and Shift, lines and pages, and the zoom per notch.
- `packages/editor/src/user-settings.test.ts`: defaults, kept for the next start, values not accepted read as defaults, listeners, booleans and numbers within bounds.
- `packages/editor/src/selection.test.ts`, `frames.test.ts`, `editor.test.ts`: a drag on empty canvas moves the canvas and keeps the selection, a click clears it, a locked element is empty canvas, Shift and a drag add a band, a finger held still draws a band (fake timers), a finger that moves at once moves the canvas, a mouse held still does not draw a band; on an unselected frame's background a drag moves the canvas and a click selects the frame, which a drag then moves.
- `packages/extensions/routes/src/jump-motion.test.ts`: the motion preference decides whether a jump moves.
- `tests/e2e/navigation.spec.ts` (Chromium, Firefox; WebKit where Playwright's WebKit runs): the wheel without Ctrl zooms with the point under the pointer within a pixel; a drag on empty canvas and on an unselected frame's background moves the canvas; Shift and a drag select; a finger held still and dragged selects; the settings dialog with the keyboard; Trackpad: the wheel scrolls and Ctrl with the wheel zooms; Mouse: both zoom; the settings kept after a reload; the language from the dialog; the zoom buttons; a presentation follows the setting.
- `tests/e2e/webkitgtk/camera_check.py`: in WebKitGTK with real input: the wheel zooms with and without Ctrl, the point within a pixel; a drag on empty canvas moves it; Shift and a drag select; Trackpad from the corner switch: the wheel scrolls, Ctrl with the wheel zooms.
