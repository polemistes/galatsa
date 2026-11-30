# 0020 Editing the path on the canvas, slides that follow any element, and the overview

- Status: proposed
- Date: 2026-11-30
- Code: the stop views `ElementView` (`kind: "element"`, replacing the frame view) and `OverviewView` (`kind: "overview"`), `viewRegion`, `elementBox`, `contentBounds`, `fitToAspect`, `defaultElementPadding`, `ELEMENT_PADDING` and `OVERVIEW_PADDING` in `packages/core/src/model` (`types.ts`, `route.ts`, `grammar.ts`, `fragment.ts`, `purge.ts`) and the paste of such stops in `packages/core/src/ydoc/document-ops.ts`; `ToolService` (`EditorServices.tools`), `UserSettingsService` (`EditorServices.settings`), `CommandDefinition.selectionMenu` (`SelectionMenuEntry`) and `CommandDefinition.follows` (`FollowUpArgs`) in `packages/extension-api`; the two services, `EditorOptions.settings`, `Editor.settings`, `rawSetting`, the extensions' entries in the selection's context menu, the icon `route-edit`, and no text editing from a double click on a press the tool owns, in `packages/editor`; the path tool (`path-tool.ts`), what it draws (`picture.ts`, replacing `overlay.ts`), the commands `add-stops-from-elements` (replacing `add-stops-from-frames`), `add-overview`, `point-stop-at`, `set-stop-area`, `zoom-to`, `toggle-path-editing`, `set-new-frames-as-slides` and `new-frame-as-slide`, and the panel's buttons in `packages/extensions/routes`; `tests/e2e/path-editing.spec.ts`

## Context

The users asked to make and change a path where they see it, on the canvas, rather than only in the path panel's list:

- A mode, "Edit path", in the path panel and the toolbar, ended with "Done" or Escape, where the path is shown as lines between numbered marks, and each slide as a numbered rectangle showing exactly what the camera shows, in the shape of the screen.
- A click on a frame or an element puts it last in the path; a slide on an element that is not a frame shows it with a little air around it and follows it when it moves.
- A drag from a mark to a frame or an element adds a slide: from the last mark, last; from another mark, right after it. Each line has a small "+" in its middle that is dragged to a frame or an element to put a slide in between.
- A mark dragged to another frame or element makes its slide follow that instead; dragged out onto empty canvas, the slide is taken out of the path (not deleted).
- A free area is moved and resized directly, keeping the screen's shape.
- A button in the mode adds what is seen now, last.
- "New frames become slides": a frame that is drawn is put last in the path; a check box in the path panel, off by default (the users' decision).
- "Add overview": a slide that always shows all the content, also content added later.
- A right click on a frame or an element: "Add to the path" and "Zoom here".

Until now a slide followed a frame (`{kind: "frame"}`) or showed a free rectangle ([0001](0001-document-model-and-file-format.md), section 6.2), and the path was drawn by an overlay while the panel was open ([0013](0013-routes-and-stops.md)).

There are no earlier versions, files or clipboards to support: the format changes without an upgrade.

## Decision

### What a slide shows (the document model)

A stop's view is one of three ([0001](0001-document-model-and-file-format.md), section 6.2):

- **`{kind: "element", element, padding}`** replaces the frame view. It shows the upright rectangle around any element: a frame's or another sized element's box, turned by its rotation (so a turned element is shown with the upright rectangle around it), or the members a group shows. It is in the element's parent's space, so it follows the element when it moves, turns or changes size, and the camera anchors near it. The padding is a share of the larger side: the editor gives a frame none and other elements 10 % (`defaultElementPadding`).
- **`{kind: "rect", space, x, y, w, h}`**, a free area, as before.
- **`{kind: "overview", padding}`** shows all the content (`contentBounds`: the union of the turned boxes of every sized element the user sees, frames and what is in them included, backgrounds left out: an image used as a background, [0021](0021-colours-and-the-canvas-background.md), is not content, and may be far larger than it) with 5 % padding, in root space, worked out each time it is shown. An empty canvas shows nothing, and the slide is skipped, as a slide whose element is missing entirely.

`stopRegion` works out each from the document as it is (`viewRegion`); the player, the thumbnails, the jumps and the presentation all go through it, so they agree. Copying, pasting, tidying up and an export for sharing treat an element slide as they treated a frame slide (a slide whose element is gone and not copied becomes a free area showing the same place). The overview needs nothing of the sort: it is the same in any document.

`fitToAspect(rect, aspect)` grows a rectangle to a screen's shape about its centre: what the player's camera shows of a region on such a screen (`viewOfRegion`, zoom to fit, centred). The editor draws each slide as that rectangle in the presentation's screen format (0018), so what is drawn is what is shown; a test compares the two for every kind of slide, in 16:9 and 4:3.

### Editing the path is a tool

"Edit path" is a tool of the routes extension, `galatsa.routes/edit-path` (key P, in the toolbar with the other tools), so it gets the pointer and draws over the canvas the way a tool does, and the selection tool's rules (selecting, moving, a double click for a new text, [0019](0019-around-the-selection.md)) do not apply while it is on. The wheel and the space bar work as with any tool (they are the editor's); a drag on empty canvas, or on an element, moves the canvas, as with the selection tool ([0017](0017-navigation-and-user-settings.md)). Its overlay replaces the route line: the path is drawn only while it is edited (Claude's choice: the path panel is always open now, and the line over everything was in the way).

The tool draws, for the path shown, each slide as the rectangle of the screen format with its number at the top left; a line through the centres of the slides' regions in playing order, a numbered mark at each centre, and a "+" in the middle of each line; marks of slides with the same centre (the same element twice, two overviews) are drawn a step (28 px) below each other, and the line runs through the marks, so that every mark and every "+" can be seen and reached, and numbers at the same corner are moved aside; by the last mark, and by the mark under the pointer, a small "+" of its own; corner handles on free areas; and free areas that are in no step of this path, dashed and without a number. Sizes are in screen pixels whatever the zoom. What it draws is worked out from the document, the chosen path and the screen format, and kept until one of them changes (`pathPicture`), so a pan does not work it out again. The resolved elements it reads (`resolverOf`) are kept until an element changes, not when only slides or paths do, and shared with the thumbnails; the bounds of all the content are worked out once per state of the elements (`contentBounds`, kept with the resolver that worked them out). The editor draws the tool's overlay again on every change of the document, whether or not an extension draws an overlay.

What a press does, in this order of what is under it:

| Under the pointer                       | A click                                | A drag                                                                                                  |
| --------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| the "+" by a mark                       | chooses the slide                      | to a frame or an element: a new slide following it, right after this one (last, from the last)          |
| a mark                                  | chooses the slide                      | to a frame or an element: the slide follows that; out onto empty canvas, 48 px or more: out of the path |
| the "+" on a line                       | nothing                                | to a frame or an element: a new slide following it, between the two                                     |
| a corner of a free area                 | chooses the slide                      | resizes it, the opposite corner fixed, in the screen's shape                                            |
| the edge of a free area                 | chooses the slide                      | moves it                                                                                                |
| the edge of a free area not in the path | puts it last in the path               | moves the canvas                                                                                        |
| a frame or an element                   | a slide following it, last in the path | moves the canvas                                                                                        |
| empty canvas                            | nothing                                | moves the canvas                                                                                        |

While a mark or a "+" is dragged, a dashed line runs from it to the pointer and the frame or element under the pointer is outlined; a mark dragged far enough out to be taken out of the path (48 px from where the mark stood, measured the same way for the drawing and for letting go) is drawn red with a cross; over the element its slide follows already, nothing is marked and letting go does nothing. A slide put last comes after the path's last entry, also one that shows nothing now. Delete with the pointer on a free area that is not in the path (where the pointer is, with the camera as it is when the key is pressed) deletes it if no path uses it; one that a path uses is not deleted there (the warning of [0013](0013-routes-and-stops.md) belongs to the panel), and a message says so. Escape ends a drag, and otherwise the tool. Nothing is selected while the path is edited: the tool clears the selection when it starts and at every press and key (a right click selects an element for its menu), takes Delete, Backspace and Ctrl+A itself, so no key acts on a selection that is not shown. The first time the path is edited in a document, the editor's message gives the short help. The tool writes nothing itself: every change is a command, one undo step (`add-stops-from-elements`, `point-stop-at`, `remove-visit`, `set-stop-area`, `add-visit`, `delete-stop`). A slide that is pointed at something else keeps its name, notes, speed and what it shows and hides, in every path that has it.

The tool tells the editor that every press is its own (`ownsPress`), so that a double click neither makes a text nor, now, edits one: the editor leaves a text alone when either press of a double click was the tool's own (with the selection tool, a handle over a text).

### The path panel

- **"Edit path"** in the row of the path's buttons (by "New path" and "Delete path"), pressed while the path is edited; it runs `toggle-path-editing`. Starting the tool opens the path panel if it was folded, and clears the selection.
- The foot of the panel is one row, so that the list keeps room for three thumbnails at 1280 × 720 (the labels of the path's list and name are for screen readers only, the name field shows its label while empty): "+ Slide from the visible area", or, while the path is edited, **"+ Add the visible area"** (last in the path) and **"Done"**; and a button **"More for the path"** (⋯), which opens a box over the foot of the list with the choices used less often. The box moves nothing in the panel when it opens; Escape, or a press outside it, closes it.
- In the box: the short help while the path is edited, **"+ Add overview"** (`add-overview`, after the chosen slide), **"+ Slides from selected elements"** (greyed out when nothing is selected, so that the panel does not change with the selection), **"New frames become slides"**, a check box kept in the user's settings, and the screen format.

A slide is named after the element it follows (a frame's or any element's name), an overview without a name "Overview"; the chosen slide's properties say "Follows the frame …", "Follows the element …", "Shows a fixed area" or "Shows all the content".

### New frames as slides: a follow-up command

The frame is made by the basics' `frame` command, from the frame tool, "New frame here" in the canvas's menu, or "Frame around" the selection; the routes extension cannot change those. `CommandDefinition.follows` (additive) makes a command a **follow-up** of another: each time that one has run and succeeded, from anywhere, the follow-up runs right after it, inside the same undo step, with `{ args, result }` as its arguments, if its `enabled` allows it. A follow-up never runs inside itself: follow-ups that follow each other in a ring stop when they come round, and `CommandRegistry.followProblems()` lists rings and follow-ups of commands that are not registered, which the editor reports when it loads the extensions (for developers). **A follow-up that throws does not stop what the user asked for** (Claude's choice): the command and everything that ran with it are taken back, and a command that is one undo step runs again without its follow-ups, as one undo step, with a message that something an extension adds could not be done. A command that is not one undo step (it may have made steps of its own) fails as before. `new-frame-as-slide` follows `galatsa.basics/frame`: with the setting on, the new frame is put last in the path shown (a new path when there is none) and the editor's notice says "Added to the path". Undo takes the frame and its slide back together.

The setting belongs to the user, not to the presentation: `EditorServices.settings` (`UserSettingsService`, additive) gives extensions the user's settings by key ("<extension id>.<name>", here `galatsa.routes.newFramesAsSlides`), in the same store as the editor's own ([0017](0017-navigation-and-user-settings.md)). Setting it is not an undo step. An extension reaches only its own keys: the command registry gives each command, the editor each tool and each panel, the service through `servicesFor(services, extension)`, which throws for any key that does not begin with the extension's id and a dot, so that no extension reads or changes the program's settings or another extension's.

### Starting and ending a tool from a panel

`EditorServices.tools` (`ToolService`, additive): the current tool, picking a tool offered in the mode, and back to the default tool. The panel's button runs `toggle-path-editing`, which uses it; the command's `active` shows it pressed.

### The selection's context menu

`CommandDefinition.selectionMenu` (`SelectionMenuEntry`, additive, with a group and a label of its own) offers a command in the context menu of a right click on an element or a frame, after the editor's own entries and before "Select all", grouped as the canvas's menu groups its entries. It runs as a shortcut does, with the selection, and is greyed out when it would be refused. The routes extension offers:

- **"Add to the path"**: `add-stops-from-elements` with the selection (the same command as the button over the selection, which now works for every element, not only frames).
- **"Zoom here"**: `zoom-to` flies the camera, as a jump to a slide does, to show one element as a slide following it would, or several in the box around them with 10 % air. Not an undo step. (The navigation's "View the selection", Shift+2, fits the camera at once; "Zoom here" is the slide's view.)

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

- A frame slide has no margin; any other element gets 10 % of its larger side; the overview 5 %.
- The path is drawn only while it is edited.
- A drag _from a mark_ adds a slide only from the small "+" by the mark (shown by the last mark, and by the mark under the pointer); a drag of the mark itself points the slide at something else or takes it out. The users' wish had both on the mark; the two would otherwise clash.
- A mark must be dragged at least 48 pixels out onto empty canvas before letting go takes its slide out of the path.
- A click on what the last slide follows already does nothing.
- A free area is moved by its edge, not by its inside, so that a click inside it still reaches the elements there; resizing gives it the screen's shape.
- A free area not in the path is put back with a click on its edge, and deleted with Delete while the pointer is on it, only when no path uses it.
- Clicks on a mark or a free area's edge choose that slide.
- "New frames become slides" also covers "New frame here" and "Frame around" the selection: they run the same command as the frame tool.
- "Add to the path" from the menu or the selection's toolbar comes after the chosen slide, as from the panel; a click in the mode and "+ Add the visible area" in the mode put it last.
- "Edit path" stands with the path's own buttons; the choices used less often are in a box behind "More for the path"; the help of the mode is the editor's message the first time, and in that box.
- Marks that would fall together are spread downwards, 28 px apart.
- Nothing is selected while the path is edited.
- A follow-up that fails leaves the command it follows done without it, with a message.
- A free area moved or resized takes the space of the innermost frame that holds all of it.
- A region of no size at all (an element of 0 × 0) is shown as a square of 100 units.
- Backgrounds ([0021](0021-colours-and-the-canvas-background.md)) are empty canvas for the path tool (a click on one adds nothing, a drag moves the canvas, as everywhere), and the overview leaves them out.
- A double click edits no text while the path is edited.

## Known limitations

- Creating and changing a path on the canvas is done with the mouse (or a finger); with the keyboard, the path panel and the selection's toolbar and menu do the same work.
- A frame's name above it is not a target in the mode; its background is.
- The mode draws in root space, as tool previews do: under deep zoom far from the root it shares their precision limit ([0007](0007-editor-foundation.md)).
- An element inside a group is reached as the group, as clicks reach it ([0008](0008-selection.md)).

## Tests

- `packages/core/src/model/model.test.ts`: a turned element's upright box with and without padding, a group's members, an empty group; the overview of an empty canvas, and of content added afterwards inside a frame; `fitToAspect`.
- `packages/core/src/ydoc/property.test.ts`, `scenario.ts` and the sample document (`testing.ts`): random documents with element and overview slides, so "save and open gives an equal document" and the merge properties cover them; `packages/format/src/file.test.ts` writes and reads the sample with both.
- `packages/extension-api/src/command.test.ts`: a follow-up in the same undo step with its arguments and result, left out where it is not enabled, and failing the whole command when it throws.
- `packages/extensions/routes/src/path-tool.test.ts` (Node, the real editor, drawing nothing): the tool started from the panel's command, ended with Escape, picked with P; a click on a frame and on an element, last, one step each, nothing for the last one again or for empty canvas, a drag on an element moving the canvas; a drag from the last mark's "+", from a line's "+" and from the first mark's "+", one step each, nothing on empty canvas; a mark dragged to an element, keeping name and notes; a mark dragged out, nothing under 48 pixels, the slide kept; a free area moved by its edge and resized by its corner in 16:9; a free area outside the path put back with a click, not deleted while a path uses it (with the message), deleted when none does; a click on a mark choosing the slide without a step; no text made or edited by a double click; a slide following a shape that is moved, turned and resized; a group's members; the overview added as one step, showing a shape added afterwards; each kind of slide drawn as the area the player shows on a 16:9 and a 4:3 screen; `point-stop-at` and `set-stop-area`; new frames as slides off by default, on through the setting (no step), the frame tool's frame and its slide one step that undo takes back together, a frame around the selection, and a new path when there is none; the element's context menu with "Add to the path" and "Zoom here", together before "Select all", the first one step, the second none; "Zoom here" showing one element as its slide would.
- `packages/extensions/routes/src/routes.test.ts`: slides of the selected elements (frames without a margin, a shape with 10 %); the path drawn only while it is edited, following a moved frame.
- `packages/core/src/ydoc/element-stops.test.ts`: a slide that follows a group deleted with its members keeps its last area, becomes a free area of it in an export for sharing (with its name and notes) and in an imported copy; an element of 0 × 0 shown as a square, a line as it is.
- `packages/extensions/routes/src/path-tool.test.ts`, after the review: nothing selected for Delete, Backspace, Ctrl+A or Ctrl+D, also after a right click; marks and "+" of an overview, an element, the overview again, another element and the first again all found where they are drawn, and a mark spread below another dragged to an element; a click after a last entry that shows nothing; 48 px from the mark, not from the press; no target marked over the element the slide follows; Delete after a zoom; a free area moved into a frame, deeper, and out again; the area the player shows also for slides in nested frames and with the camera anchored in a frame.
- `packages/extension-api/src/command.test.ts`: a failing follow-up leaves its command done, one step, with the message; a ring of follow-ups runs each once and is reported with an unknown one; a command reads and writes its own extension's settings only.
- `packages/editor/src/extension-overlays.test.ts`: a tool that draws is drawn again on a document change also where no extension draws an overlay. `packages/editor/src/canvas-actions.test.ts`: a double click on a selection handle over a text edits nothing, in the middle of the text it does.
- `tests/e2e/path-editing.spec.ts` (Chromium and Firefox): "Edit path" in the panel; four slides made with four clicks, one step each; one put in between with the "+" on a line, one pointed at another element by its mark, one taken out by a drag of its mark onto empty canvas, each one step; Ctrl+Z takes the last back and Ctrl+Shift+Z brings it again; "+ Add the visible area" and "+ Add overview" (behind "More for the path") one step each; Escape ends, with "Edit path" no longer pressed and "Done" gone; a right click on an element offers "Zoom here" and "Add to the path", one step. A second test turns "New frames become slides" on in the panel: a frame drawn with the frame tool is put last in the path, one step with the frame, with the message, and the box is still ticked after a reload.
- `tests/e2e/routes.spec.ts`: at 1280 × 720 the list has room for three thumbnails, also while the path is edited, and keeps its height when something is selected.
- `tests/e2e/routes.spec.ts`: the path's mark drawn on the canvas only while it is edited.

## Alternatives considered

- **The frame view kept, with a second view for other elements**: two kinds that do the same thing; a frame is an element with a size like any other.
- **A stored rectangle for the overview, made when the slide is added**: it would not show content added later, which the users asked for.
- **The mode in the selection tool, as a state of it**: the selection tool's rules (selecting, moving, the double click) would each need an exception, and the editor already knows tools; a tool of its own also leaves the selection tool's code alone.
- **New frames as slides in the frame tool itself**: the selection extension would have to know the routes extension. A follow-up keeps them apart, and covers every way a frame is made.
- **Buttons of the mode on the canvas**: the editor has no place on the canvas for a tool's buttons; the path panel is always there and is opened when the mode starts.
