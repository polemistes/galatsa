# 0019 Around the selection: empty canvas, the padlock and the selection's toolbar

- Status: proposed
- Date: 2026-11-30
- Code: `canvas` (`CanvasAction`, `CanvasPlace`) and `selectionToolbar` (`SelectionToolbarButton`) on `CommandDefinition`, and `elementAt`'s `locked` option on `SceneQuery`, in `packages/extension-api`; `Editor.canvasPlace`, `canvasActions`, `runCanvasAction`, `pointerActive` and `worldToScreen`, and the double click in `packages/editor/src/editor.ts`; the canvas's menu in `packages/editor/src/context-menu.ts`; `selection-toolbar.ts` and `SelectionToolbar.svelte` in `packages/editor/src/ui`; the padlock, `selectionBox`, `handlePoints` and `lockOwner` in `packages/extensions/select/src/tool.ts`; `canvas` on the text extension's `insert` and the routes extension's `add-stop-from-view`, `selectionToolbar` on its `add-stops-from-frames`; lock and unlock in quick mode in `packages/extensions/basics`; `tests/e2e/selection-bar.spec.ts`

## Context

Users who tried the program wanted the common actions where they are looking, not only in the toolbar and the context menu of a selection:

- A double click on empty canvas should start a new text there, as in other canvas programs.
- A locked element cannot be clicked (clicks pass over it, [0008](0008-selection.md)), and the only way to unlock it was a right click and the context menu, which nobody finds.
- A right click on empty canvas offered the selection's actions, mostly greyed out; it should offer what can be done there: insert a text or an image, paste, a new frame, the visible area as a slide of the path.
- A small toolbar over the selection, as in most drawing programs: colour, to the front, to the back, lock, add to the path, delete.

The editor knows nothing of the text or the routes extension: what a right click or a double click on empty canvas offers must come from the extensions, through the interface ([0005](0005-extension-interface.md)).

## Decision

### Commands offered on empty canvas

`CommandDefinition` gets an optional `canvas: CanvasAction`. The editor offers such a command in the context menu of empty canvas, with its arguments worked out for the place (`args(place)`); the place (`CanvasPlace`) is the point in root space, the frame there that elements can be put into (`frameAt`: seen and not locked, or null for the canvas), the point in that frame's space, and the zoom. `group` puts entries together, `label` gives the menu entry a text of its own. `editsText` says the command returns an element whose text is edited in place at once, as after the text tool; a box left empty is then taken back as if never made, without an undo step. `doubleClick` makes the command the canvas's double-click action (the first registered one that says so).

The text extension's `insert` is such a command, with `editsText` and `doubleClick`: its first line is centred on the point, at the text tool's size for the zoom, in the frame there. The routes extension's "slide from the visible area" is offered as "Add the visible area to the path".

### The menu on empty canvas

A right click on empty canvas (no element there, or only a locked one, which a right click selects as before) and outside the box around the selection clears the selection, as a click there does, and opens the canvas's menu:

1. what inserts: the extensions' entries of the group `insert` (Insert text), then the editor's "Insert an image…", which places the image where the menu was opened;
2. Paste, and "New frame here": a frame of the frame tool's size for a click (480 × 270 on screen) with its corner at the point, in the frame there, selected;
3. the extensions' other entries, by group (Add the visible area to the path);
4. Select all.

Inside the box around the selection, between its elements, the menu is the selection's, as a drag there moves the selection ([0017](0017-navigation-and-user-settings.md)). Every entry that changes the document is one undo step.

### A double click on empty canvas

The editor sees double clicks before the tool, as for editing a text ([0011](0011-text.md): two presses of the primary button within 500 ms and 5 pixels). Where it is not on a text that can be edited, and the selection tool is the current tool, and the point is empty canvas (nothing there, or a locked element, which counts as empty canvas as for a drag) or a frame's background, but not the name above a frame, the canvas's double-click action runs there: a new text, in the frame on a frame's background. Other tools get the press as before. The press is not the tool's; the new text is one undo step.

### The padlock

A click (no drag) with the selection tool on a locked element clears the selection and shows a padlock by the element: a white disc of 14 px radius with a closed padlock, 6 px beyond the upper right corner of its bounds, kept 6 px inside the canvas so that it is seen also when the corner is out of view. A click on the padlock unlocks the element, as one undo step, and selects it. A press anywhere else, Escape, a change of the selection and editing a text hide it. Where the element is locked because a container of it is (a locked frame), the padlock is the outermost container locked itself (`lockOwner`), since unlock refuses an element in a locked container. The pointer is a hand over it.

To find the locked element, `SceneQuery.elementAt` takes `{ locked: true }`: the selection tool's clicks pass over locked elements, and only the padlock asks for them.

The padlock is drawn on the canvas by the tool, not in the page: it belongs to the tool's clicks, as the handles do. A finger held still on a locked element (a band, 0017) that is let go without a drag shows it too.

### Lock and unlock in quick mode

The toolbar over the selection locks and the padlock unlocks, in either mode, so `lock` and `unlock` are offered in quick mode too (they were in advanced mode only, an earlier choice of ours that was to be revisited with the editor). The context menu of a selection offers them there as well.

### The toolbar over the selection

A small row of buttons over the selection (`SelectionToolbar.svelte`, its contents in `selection-toolbar.ts`):

- **Colour**: the first colour field of the selected elements' type, when every selected element is of that one type: a shape's fill, a text's colour, a line's colour (a line has no fill). It uses the browser's colour picker, as the properties panel does for now; a colour being dragged is previewed and committed once, one undo step. Not shown for a mix of types, nor for types without a colour (images, frames, groups).
- **To the front**, **to the back**: the basics' commands.
- **Lock**, or **Unlock** when that is what the selection allows (a locked element selected with a right click).
- Every command with `selectionToolbar` (an additive member of `CommandDefinition`, with an optional tooltip of its own), in registration order: "Add to the path" (the routes extension's slides from the selected frames; greyed out for other elements).
- **Delete**.

A button runs its command as a shortcut does, with the selection, as one undo step, and is greyed out when the command would be refused. Tooltips carry the shortcut, as in the toolbar.

**When it is shown.** With the selection tool, while something is selected, the canvas takes input, nothing is presented, no text is edited, and no pointer is down on the canvas: it goes as soon as a press begins (a drag of the selection or a handle, a band, a pan) and comes back when it ends (`Editor.pointerActive`). It follows the camera.

**Where it stands.** Centred over the selection, above the box around the selection and every place a handle can stand (corners, sides and the rotation handle 24 px above, each with its 7 px reach, on the box enlarged to at least 28 px as the tool does), 8 px from it, kept 8 px inside the canvas sideways. Where there is no room above, it goes below. Where there is room neither above nor below (a selection taller than the canvas), it takes the top or the bottom edge of the canvas where no handle is, and is hidden if both have one. It is hidden when the selection is out of view. It is measured before it is shown, so it never appears over a handle, even for a moment.

**Keyboard.** It is the first thing in the interface's layer, so Tab from the canvas reaches it first; the arrow keys, Home and End move along it, Escape gives the keyboard back to the canvas. After a click with the mouse the canvas has the keyboard again, as after the toolbar's buttons; pressed with the keyboard, the focus stays in it, on the next button when the one pressed is greyed out (to the front, once in front), or goes back to the canvas when it closes (delete).

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

- A right click on empty canvas clears the selection, as a left click there does; inside the box of the selection it keeps the selection's menu.
- The canvas's menu keeps "Select all" at its end, and "Insert an image…" places the image at the point.
- A new frame from the menu has the frame tool's size for a click, its corner at the point.
- A double click on a locked element starts a text there (it counts as empty canvas, as for a drag).
- The padlock: where it stands, its size, that a click on a locked element clears the selection, that unlocking selects the element, and that the padlock of an element in a locked container unlocks the container.
- Lock and unlock in quick mode.
- The toolbar's colour is the type's first colour field; none for a mix of types. Its order: colour, to the front, to the back, lock, extensions' buttons, delete. It is hidden during any press on the canvas, also a click.
- Above the selection, else below, else at an edge of the canvas, else hidden.

## Known limitations

- The padlock is reached with the mouse (or a finger) only, as the canvas has no keyboard way to a locked element yet ([0008](0008-selection.md)).
- An element locked inside a group that is not locked (made by locking, then grouping) gets no padlock: the click finds the group, which is not locked.
- "Add to the path" in the toolbar works for frames only, as the command does; for other elements it is greyed out.
- The toolbar's colour is the browser's colour picker, without a palette.
- "Paste" in the canvas's menu pastes where pastes land ([0014](0014-stacking-and-frames.md)), not at the point of the right click.
- The toolbar's place is worked out when the editor tells of a change (selection, camera, document, tool, pointer); a change of the canvas's size alone moves it at the next such change.

## Tests

- `packages/editor/src/canvas-actions.test.ts`: the canvas's menu with the text extension's entry, the editor's own, a test extension's entry with its own label and arguments for the place, and select all; the selection cleared; the selection's menu between the selection's elements; a text inserted from the menu at the point and edited, as one step, taken back without a step when left empty; a new frame at the point at the frame tool's size, one step, undone; the place's frame and the point in its space, a frame from the menu put into it; a double click on empty canvas, on a frame's background (into the frame), on a locked element; none on an element, a frame's name or with another tool; a text from a double click left empty taken back without a step.
- `packages/editor/src/padlock.test.ts`: the padlock unlocks the element clicked as one step and selects it, undone; hit within its radius only; not there without a click on the locked element, and gone with Escape; on screen when the corner is not; for an element in a locked frame, the frame unlocked.
- `packages/editor/src/ui/selection-toolbar.test.ts`: shown with the selection tool and a selection only, not with another tool, while a pointer is down or while a text is edited; the buttons in order, enabled as their commands are, a test extension's button with its tooltip; the colour of a shape (fill), a text (colour), a line (its stroke), none for a mix; each button one undo step, unlock for a locked element; every handle inside what it keeps clear of, and its place above and centred; below where there is no room above; at an edge where no handle is, or hidden; hidden for a selection out of view.
- `packages/extensions/basics/src/commands.test.ts`: lock and unlock in quick mode.
- `tests/e2e/selection-bar.spec.ts` (Chromium and Firefox; WebKit where Playwright's WebKit runs): a double click on empty canvas starts a text, one step, and on a frame's background puts it into the frame, taken back when left empty; the padlock unlocks a locked element as one step, undone, and is not there before the element is clicked; the canvas's menu and its entries, a new frame at the point (one step), a text being edited, the visible area added to the path (one step); the toolbar over the selection above the rotation handle and centred, hidden during a drag, the colour and to the back as one step each, reached with Tab, moved along with the arrows, Escape back to the canvas, lock, delete and undo.
- `tests/e2e/webkitgtk/selection_bar_check.py`: in WebKitGTK with real input: a double click on empty canvas starts a text, the canvas's menu opens with a right click on empty canvas, the padlock unlocks a locked element, and the toolbar over the selection is shown above the handles and deletes the selection, undone.
